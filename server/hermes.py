"""Hermes Agent als Werkzeug-Backend für fremde Modelle.

Warum überhaupt: `claude -p` kann Dateien und Terminal, aber nur mit einem
Anthropic-Konto. Reine Chat-Anbindungen (llm.py) können jedes Modell, aber
keine Werkzeuge. Hermes schließt die Lücke — ein Agenten-Framework, das die
Werkzeugschleife für beliebige OpenAI-kompatible Modelle fährt, inklusive
lokaler über Ollama.

Gesprochen wird **ACP** (Agent Client Protocol) über stdin/stdout des
Unterprozesses `hermes acp`. Das ist bewusst dieselbe Form, in der app.py
schon `claude -p --output-format stream-json` fährt: ein Prozess, Zeilen mit
JSON, kein Server, kein Port, kein Token. Editoren wie Zed sprechen dasselbe
Protokoll, es ist also keine Sonderlocke für uns.

Aufrufreihenfolge (die Namen stammen aus dem ACP-Schema, nicht geraten):
    initialize → session/new {cwd} → session/set_model → session/prompt
    ← session/update  (agent_message_chunk, agent_thought_chunk, tool_call …)
    → session/cancel  (Stop-Knopf)
"""
import asyncio
import json
import os
import re
import shutil
import sqlite3
from contextlib import closing
import threading
import time
import urllib.request
from pathlib import Path

from server.geheim import nur_fuer_mich
from server import config as cfg
from server import llm as llmmod

# Liegt in server/ — Daten und Einstellungen bleiben im Projektordner darüber.
BASE_DIR = Path(__file__).resolve().parent.parent

# Die offizielle Installationsroutine. Wird nur nach ausdrücklichem Klick in
# den Einstellungen ausgeführt — nichts davon passiert von allein.
INSTALL_URL = "https://hermes-agent.nousresearch.com/install.sh"


def hermes_bin() -> str:
    """Pfad zum hermes-CLI, oder "" wenn es nicht installiert ist.

    Über shutil.which statt eines festen Pfads: die Installationsroutine legt
    den Aufruf-Wrapper je nach System nach ~/.local/bin, /usr/local/bin oder
    ins Termux-Präfix. which() wertet außerdem PATHEXT aus, was unter Windows
    nötig ist.
    """
    return shutil.which("hermes") or ""


def hermes_home() -> str:
    """HERMES_HOME für Unterprozesse.

    Vorrang hat die Umgebung, dann die Einstellung, dann der Standard des
    Installers. Konfigurierbar, weil ~/.hermes bereits belegt sein kann —
    etwa von einem Container, der unter fremder Benutzerkennung lief.
    """
    env = os.environ.get("HERMES_HOME", "").strip()
    if env:
        return env
    try:
        from server import config as cfg
        p = (cfg.load_settings().get("hermes") or {}).get("home", "").strip()
        if p:
            return os.path.expanduser(p)
    except Exception:
        pass
    return str(Path.home() / ".hermes")


def version() -> str:
    if not hermes_bin():
        return ""
    try:
        import subprocess
        out = subprocess.run([hermes_bin(), "--version"], capture_output=True,
                             text=True, timeout=20, env=child_env()).stdout
        return out.strip().splitlines()[0] if out.strip() else ""
    except Exception:
        return ""


def child_env() -> dict:
    """Umgebung für hermes-Unterprozesse.

    CONSTRUCT bleibt die eine Stelle, an der Schlüssel gepflegt werden: die
    aus .llm-config.json werden hier in die Variablennamen übersetzt, die
    Hermes erwartet. Zwei getrennte Schlüsselverwaltungen wären genau die
    Sorte Doppelpflege, bei der eine davon veraltet.
    """
    env = dict(os.environ)
    env["HERMES_HOME"] = hermes_home()
    # Ohne das fragt der Agent beim ersten unbekannten Shell-Hook auf einem
    # Terminal nach, das es hier nicht gibt — der Lauf bliebe stehen.
    env["HERMES_ACCEPT_HOOKS"] = "1"
    for pid, var in (("openai", "OPENAI_API_KEY"), ("gemini", "GEMINI_API_KEY"),
                     ("deepseek", "DEEPSEEK_API_KEY")):
        key = llmmod.provider_conf(pid).get("api_key") or ""
        if key:
            env[var] = key
    return env


# ---------- Persona und Kalender für fremde Modelle ----------
# Claude bekommt SOUL.md/USER.md und den Kalender bei jedem Lauf per
# --append-system-prompt. Hermes kennt dafür keinen Schalter, lädt aber
# $HERMES_HOME/SOUL.md als Identität — und friert den System-Prompt beim
# Start einer Sitzung ein. Also: der feste Teil (Persona, Sprache) wandert in
# SOUL.md, der Kalender (ändert sich laufend) geht mit jeder Nachricht mit.
SOUL_MARK = ("<!-- Von CONSTRUCT geschrieben (SOUL.md + USER.md aus ⚙ Persona). "
             "Änderungen bitte dort — diese Datei wird überschrieben. -->")
HERMES_DEFAULT_SOUL = "You are Hermes Agent, built by Nous Research."
CTX_OPEN, CTX_CLOSE = "[CONSTRUCT-Kontext]", "[/CONSTRUCT-Kontext]"
# Vorn (lokale Modelle) oder hinten (alle anderen, ältere Sitzungen).
_CTX_RE = re.compile(r"(^\s*" + re.escape(CTX_OPEN) + r".*?" + re.escape(CTX_CLOSE) + r"\s*)"
                     r"|(\s*" + re.escape(CTX_OPEN) + r".*?" + re.escape(CTX_CLOSE) + r"\s*$)", re.S)
# Kleine lokale Modelle: Kontext VOR die Nachricht und ohne Bild-Anleitung.
# Hinten angehängt plapperte ein kleines Modell bei kurzen Bitten ("Sag nur:
# eins") den Block nach, statt zu antworten — das Letzte, was es las, war der
# Kontext.
LOKAL = ("ollama",)


def lokale_persona() -> str:
    """Eigene Persona für lokale Modelle ("" = keine, dann gilt Codys)."""
    return cfg.persona_read("lokal").strip()


def _wait_hint() -> str:
    return cfg.L(
        "Neue Nachrichten werden erst nach dem Werkzeugaufruf verarbeitet. "
        "Nutze für längere Arbeiten Hintergrundprozesse. Halte reine Warteaufrufe "
        "wie sleep oder process_manage wait kurz (höchstens 5 Sekunden pro Aufruf).",
        "Messages are processed between tool calls. Run long jobs in the background. "
        "Keep pure waits such as sleep or process_manage wait short (at most 5 seconds per call).")


def soul_text(lokal: bool = False) -> str:
    """Was in SOUL.md soll: Codys Persona, bei lokalen Modellen ggf. die eigene.

    Große Modelle bekommen dazu die festen Anleitungen (Termine, Dokumente,
    Bilder, Bausteine im Chat). An der Nachricht stünden sie in jeder
    einzelnen und blieben alle im Verlauf liegen."""
    from server import genui
    from server.core import anleitungen_text, persona_text
    eigene = lokale_persona() if lokal else ""
    if not eigene:
        if lokal:
            return persona_text()
        return "\n\n".join(p for p in (persona_text(), anleitungen_text(), genui.regeln(), _wait_hint()) if p)
    return eigene + "\n\n" + cfg.L(
        "Antworte auf Deutsch, außer der Nutzer schreibt in einer anderen Sprache.",
        "Reply in English unless the user writes in another language.")


# Es gibt nur EINE SOUL.md für alle Hermes-Läufe. Mit eigener Persona für
# lokale Modelle könnten ein Gemini- und ein Ollama-Lauf, die gleichzeitig
# starten, die falsche erwischen. Hermes liest die Datei, sobald er die
# Nachricht verarbeitet (bei ACP-Sitzungen jedes Mal neu) — so lange hält ein
# Lauf die Sperre, höchstens bis zur ersten Rückmeldung.
SOUL_LOCK = asyncio.Lock()


def sync_soul(lokal: bool = False) -> bool:
    """$HERMES_HOME/SOUL.md auf die CONSTRUCT-Persona bringen.

    Überschrieben wird nur, was fehlt, von Hermes vorgegeben ist oder von uns
    stammt — eine SOUL.md, die jemand für Hermes selbst geschrieben hat,
    bleibt unangetastet. True = die Datei trägt jetzt unsere Persona."""
    path = Path(hermes_home()) / "SOUL.md"
    want = f"{SOUL_MARK}\n\n{soul_text(lokal)}\n"
    try:
        have = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        have = ""
    except OSError:
        return False
    if have == want:
        return True
    if have.strip() and SOUL_MARK not in have \
            and not have.lstrip().startswith(HERMES_DEFAULT_SOUL):
        return False
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(want, encoding="utf-8")
        nur_fuer_mich(path)
    except OSError:
        return False
    return True


def soul_ist_unsere() -> bool:
    """Trägt SOUL.md unsere Persona, oder wird sie es beim nächsten Lauf?
    Eine selbst geschriebene SOUL.md bleibt unangetastet (sync_soul) — dann
    müssen die Anleitungen an die Nachricht."""
    try:
        have = (Path(hermes_home()) / "SOUL.md").read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return True
    except OSError:
        return False
    return (not have.strip() or SOUL_MARK in have
            or have.lstrip().startswith(HERMES_DEFAULT_SOUL))


def with_context(prompt: str, lokal: bool = False) -> str:
    """Kalender (und Bild-Anleitung) zur Nachricht legen — markiert, damit
    die Verlaufsansicht ihn wieder abschneiden kann (strip_context).

    Große Modelle mit unserer SOUL.md haben die Anleitungen schon dort
    (soul_text): an die Nachricht kommt nur, was sich ändert. Kleine lokale
    Modelle bekommen keine Bausteine (genui) — halbes JSON wäre nur ein
    kaputter Codeblock mehr im Chat — und keine Bild-Anleitung."""
    from server import genui
    from server.core import anleitungen_text, context_text, lage_text
    if lokal:
        block = context_text(bilder=False)
    elif soul_ist_unsere():
        block = lage_text()
    else:
        block = "\n\n".join(p for p in (anleitungen_text(), lage_text(), genui.regeln(), _wait_hint()) if p)
    if not block:
        return prompt
    if lokal:
        return f"{CTX_OPEN}\n{block}\n{CTX_CLOSE}\n\n{prompt}"
    return f"{prompt}\n\n{CTX_OPEN}\n{block}\n{CTX_CLOSE}"


def strip_context(text: str) -> str:
    return _CTX_RE.sub("", text).strip()


# ---------- Fehlermeldungen von Hermes ----------
# Scheitert ein Lauf am Anbieter (Limit, Key, Ausfall), schreibt Hermes das als
# gewöhnlichen Antworttext — auf Englisch, mehrzeilig und mit Ratschlägen für
# sein eigenes Terminal (/retry, /model, `hermes fallback add`), die in
# CONSTRUCT ins Leere gehen. Bekannte Fälle werden zu einem kurzen Hinweis;
# Unbekanntes bleibt, wie es ist. Vorlagen: agent/turn_failure_copy.py.
_FAIL_PATTERNS = [
    ("rate", re.compile(r"^(?P<label>.{1,60}?) (?:rate-limited every one of \d+ attempts|"
                        r"is rate-limiting requests right now) — ")),
    ("down", re.compile(r"^(?P<label>.{1,60}?) (?:reported it was overloaded on all|returned a "
                        r"server error on all|didn't respond in time on any of|didn't answer "
                        r"after) \d+ attempts — ")),
    ("key", re.compile(r"^(?P<label>.{1,60}?) rejected your (?:API key|sign-in), "
                       r"so the model can't be ")),
    ("model", re.compile(r"^Model '(?P<model>[^']+)' isn't available on (?P<label>.{1,60}?)\. ")),
]


def friendly_failure(text: str) -> str | None:
    """Hermes-Fehlertext → kurzer Hinweis (Markdown), sonst None."""
    from server import config as cfg
    head = text.lstrip()
    for kind, rx in _FAIL_PATTERNS:
        m = rx.match(head)
        if m:
            break
    else:
        return None
    label = m.group("label")
    if kind == "rate":
        msg = cfg.L(f"⚠ **Kontingent erschöpft** — {label} nimmt gerade keine weiteren "
                    "Anfragen an. Kurz warten und die Nachricht nochmal senden, oder oben ein "
                    "anderes Modell wählen.",
                    f"⚠ **Quota used up** — {label} is not accepting more requests right now. "
                    "Wait a moment and send the message again, or pick another model above.")
        reset = re.search(r"usage limit resets in ([^.]+)\.", head)
        if reset:
            msg += cfg.L(f" Das Limit wird in {reset.group(1)} zurückgesetzt.",
                         f" The limit resets in {reset.group(1)}.")
        if "free_tier" in head:
            msg += cfg.L("\n\nIm kostenlosen Kontingent ist bei Aufgaben mit Werkzeugen schnell "
                         "Schluss: jeder Werkzeug-Schritt ist eine eigene Anfrage. Die Lite-Modelle "
                         "haben mehr Luft.",
                         "\n\nThe free tier runs out quickly on tasks with tools: every tool step "
                         "is a request of its own. The Lite models have more headroom.")
    elif kind == "down":
        msg = cfg.L(f"⚠ **{label} antwortet gerade nicht** — später nochmal versuchen oder oben "
                    "ein anderes Modell wählen.",
                    f"⚠ **{label} is not responding right now** — try again later or pick "
                    "another model above.")
    elif kind == "key":
        msg = cfg.L(f"⚠ **{label} lehnt den Zugang ab** — Key unter ⚙ Einstellungen → "
                    "Modelle & Anbieter prüfen.",
                    f"⚠ **{label} rejected the credentials** — check the key under ⚙ Settings "
                    "→ Models & providers.")
    else:
        msg = cfg.L(f"⚠ **Modell „{m.group('model')}“ gibt es bei {label} nicht** — oben ein "
                    "anderes wählen.",
                    f"⚠ **Model '{m.group('model')}' is not available on {label}** — pick "
                    "another one above.")
    said = re.search(r"Provider said: (.+)", head)
    if said:
        detail = said.group(1).strip()
        msg += f"\n\n_Details: {detail[:240]}{'…' if len(detail) > 240 else ''}_"
    return msg


# ---------- Installation (nur auf Klick) ----------
_INSTALL = {"running": False, "done": True, "log": [], "error": "", "t": 0.0}
_INSTALL_LOCK = threading.Lock()


def install_state() -> dict:
    st = dict(_INSTALL)
    st["log"] = list(st["log"])[-40:]
    st["installed"] = bool(hermes_bin())
    st["version"] = version() if st["installed"] else ""
    return st


def install_start() -> dict:
    """Lädt install.sh und führt es aus — im Hintergrund, mit Protokoll.

    Zweistufig (erst laden, dann ausführen) statt `curl | bash`: so scheitert
    ein Netzfehler sichtbar, statt als leere Eingabe an eine Shell zu gehen,
    die dann brav mit Erfolg beendet.
    """
    with _INSTALL_LOCK:
        if _INSTALL["running"]:
            return {"ok": True, "already": True}
        _INSTALL.update(running=True, done=False, log=[], error="", t=time.time())

    def log(line: str):
        _INSTALL["log"].append(line.rstrip()[:400])

    def worker():
        import subprocess
        try:
            if os.name != "posix":
                raise RuntimeError(
                    "Die automatische Installation gibt es nur für Linux und macOS. "
                    "Unter Windows in PowerShell:  iex (irm "
                    "https://hermes-agent.nousresearch.com/install.ps1)")
            log("» Installationsroutine laden …")
            script = BASE_DIR / ".hermes-install.sh"
            with urllib.request.urlopen(INSTALL_URL, timeout=60) as r:
                data = r.read()
            if len(data) < 1000 or b"Hermes" not in data[:4000]:
                raise RuntimeError("Heruntergeladene Datei sieht nicht wie der "
                                   "Installer aus — abgebrochen.")
            script.write_bytes(data)
            log(f"» geladen ({len(data)//1024} KB), starte …")
            env = dict(os.environ, HERMES_HOME=hermes_home())
            proc = subprocess.Popen(
                ["bash", str(script), "--skip-setup"],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, env=env, cwd=str(BASE_DIR))
            for line in proc.stdout:
                line = line.strip()
                if line:
                    log(line)
            proc.wait()
            script.unlink(missing_ok=True)
            if proc.returncode != 0:
                raise RuntimeError(f"Installer beendet mit Code {proc.returncode}")
            if not hermes_bin():
                raise RuntimeError(
                    "Installer lief durch, aber 'hermes' ist nicht im PATH. "
                    "Meist hilft ein Neustart von CONSTRUCT.")
            log("✓ fertig")
        except Exception as e:
            _INSTALL["error"] = f"{type(e).__name__}: {e}"
            log("!! " + _INSTALL["error"])
        finally:
            _INSTALL.update(running=False, done=True)

    threading.Thread(target=worker, daemon=True).start()
    return {"ok": True}


# ---------- ACP-Client ----------
# Abbruch, wenn der Lauf so lange gar nichts mehr meldet UND kein Werkzeug
# offen ist (Werkzeuge dürfen beliebig lange still arbeiten). Schützt vor
# hängenden Anbieter-Verbindungen, ohne lange Builds zu killen.
IDLE_TIMEOUT = float(os.environ.get("HERMES_IDLE_TIMEOUT", "1200"))


class AcpError(Exception):
    """Verständlicher Fehler; wird dem Nutzer 1:1 angezeigt."""


_COMPRESSION_BUSY = (
    "Context compression is already running for this session. Please retry in a moment \u2014 "
    "your next message will be processed once the concurrent compression finishes."
)
_COMPRESSION_FOLLOWUP = (
    "[CONSTRUCT: context compression finished] Complete the interrupted reply from the saved "
    "tool results. Do not repeat actions or call tools. If anything is missing, report it."
)


def _compression_tail(sid):
    """Nur gespeicherte Werkzeugergebnisse derselben Sitzung fortsetzen."""
    with closing(_db()) as con:
        return con.execute(
            "SELECT tool_call_id, EXISTS(SELECT 1 FROM compression_locks "
            "WHERE session_id=? AND expires_at>?) FROM messages "
            "WHERE session_id=? AND active=1 AND role='tool' AND id=("
            "SELECT max(id) FROM messages WHERE session_id=? AND active=1)",
            (sid, time.time(), sid, sid)).fetchone()


def _prepared_pass(sid):
    # Hermes bereitet manche Zusammenfassungen nur im Speicher vor. ACP meldet
    # dafür kein Ende. Nur die Statuszeilen dieses Profils und dieser Sitzung lesen.
    path = _db_path().parent / "logs" / "agent.log"
    try:
        with path.open("rb") as log:
            end = log.seek(0, os.SEEK_END)
            log.seek(max(0, end - 512 * 1024))
            lines = log.read(512 * 1024).split(b"\n")[:-1]
    except OSError:
        return None, None
    pattern = re.compile(
        rb"(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d{3}) (?:INFO|WARNING) "
        rb"agent\.prepared_compaction: prepared compaction: pass "
        rb"(started|completed|cancelled|failed|crashed) session="
        + re.escape(sid.encode()) + rb"(?: |$)"
    )
    status = None
    for line in reversed(lines):
        if b"agent.prepared_compaction:" not in line:
            continue
        match = pattern.match(line)
        if match:
            status = status or match[2]
            if match[2] == b"started":
                return match[1], status
    return None, status


async def _wait_compression(sid, tools):
    # Eine parallel eingetroffene Nachricht darf keinen alten Auftrag fortsetzen.
    deadline = time.monotonic() + IDLE_TIMEOUT
    uid = prepared = None
    saw_lock = False
    while time.monotonic() < deadline:
        started, status = await asyncio.to_thread(_prepared_pass, sid)
        # Die DB zuletzt lesen: Auch während der Logprüfung kann eine Nachricht eintreffen.
        try:
            row = await asyncio.to_thread(_compression_tail, sid)
        except sqlite3.Error:
            return False
        if not row or row[0] not in tools or (uid and uid != row[0]):
            return False
        uid, busy = row
        saw_lock |= bool(busy)
        if prepared is not None:
            # Abbruch, anderer Durchlauf oder verlorene Logspur: nicht raten.
            if started != prepared or status not in (b"started", b"completed"):
                return False
        elif status == b"started":
            prepared = started
        elif not saw_lock:
            # Weder eine beobachtete Sperre noch eine laufende Vorbereitung.
            # Eine alte Erfolgsmeldung ist kein Beleg für diesen Auftrag.
            return False
        if not busy and status != b"started":
            return True
        await asyncio.sleep(1)
    return False


class AcpSession:
    """Ein Lauf gegen `hermes acp`.

    Aufbau: EINE Hintergrund-Aufgabe liest stdout und verteilt. Antworten auf
    eigene Anfragen landen in Futures, alles Übrige in einer Warteschlange,
    die run() abarbeitet.

    Das ist nicht Geschmack, sondern notwendig: liest man erst nach dem Senden
    in der Hauptschleife, wartet `initialize` auf eine Antwort, die niemand
    abholt — der Lauf steht bis zum Zeitüberlauf. Genau so ist mir das beim
    ersten Versuch passiert.

    Ein Prozess pro Lauf, kein Pool: ein Prozess, der zwischen Läufen lebt,
    müsste Sitzungszustand, Abstürze und hängende Werkzeuge überleben — viel
    Maschinerie ohne Gegenwert bei Läufen von Sekunden bis Minuten.
    """

    def __init__(self, cwd: str, model: str = "", session_id: str = ""):
        self.cwd = cwd
        self.model = model            # "anbieter:modell", z.B. deepseek:deepseek-v4-flash
        self.session_id = session_id  # gesetzt = fortsetzen statt neu
        self.proc = None
        self._next_id = 0
        self._pending = {}            # JSON-RPC-id -> Future
        self._q = None                # Warteschlange für Mitteilungen/Anfragen
        self._stderr = []
        self._eof = False
        self._open_tools = {}      # Werkzeug-ID → sicher als reine Pause erkannt
        self._can_steer = False
        self._prompts = []          # Hauptanfrage, danach ggf. /steer-Anfragen

    # -- Prozess --
    async def start(self):
        if not hermes_bin():
            raise AcpError("Hermes ist nicht installiert. Unter ⚙ Einstellungen → "
                           "„Modelle & Anbieter“ lässt es sich einrichten.")
        env = child_env()
        self._q = asyncio.Queue()
        self.proc = await asyncio.create_subprocess_exec(
            hermes_bin(), "acp", "--accept-hooks",
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=self.cwd, env=env,
            limit=64 * 1024 * 1024,   # große Werkzeug-Ergebnisse in einer Zeile
        )
        asyncio.create_task(self._reader())
        asyncio.create_task(self._drain_stderr())

    async def _reader(self):
        """Liest stdout und verteilt: Antworten in Futures, Rest in die Schlange."""
        try:
            while True:
                raw = await self.proc.stdout.readline()
                if not raw:
                    break
                raw = raw.strip()
                if not raw:
                    continue
                try:
                    msg = json.loads(raw)
                except Exception:
                    continue       # Fremdausgabe im Datenstrom ignorieren
                if "id" in msg and ("result" in msg or "error" in msg):
                    fut = self._pending.pop(msg["id"], None)
                    if fut and not fut.done():
                        if "error" in msg:
                            e = msg["error"] or {}
                            fut.set_exception(AcpError(str(e.get("message") or e)))
                        else:
                            fut.set_result(msg.get("result"))
                    continue
                # Auch beim Laden verfügbar halten: der Replay-Filter verwirft
                # die session/updates vor dem ersten Prompt.
                if msg.get("method") == "session/update":
                    params = msg.get("params") or {}
                    update = params.get("update") or {}
                    if update.get("sessionUpdate") == "available_commands_update" and (
                            not self.session_id or params.get("sessionId") == self.session_id):
                        self._can_steer = any(c.get("name") == "steer" for c in
                                              update.get("availableCommands") or [])
                await self._q.put(msg)
        finally:
            self._eof = True
            # Wartende aufwecken, statt sie in den Zeitüberlauf laufen zu lassen
            for fut in list(self._pending.values()):
                if not fut.done():
                    fut.set_exception(AcpError(
                        "Hermes hat sich beendet." +
                        ("\n" + self.stderr_text() if self.stderr_text() else "")))
            self._pending.clear()
            if self._q is not None:
                await self._q.put(None)

    async def _drain_stderr(self):
        # Muss mitgelesen werden, sonst blockiert der Prozess, sobald der
        # Puffer volläuft. Die letzten Zeilen sind im Fehlerfall die Erklärung.
        while True:
            line = await self.proc.stderr.readline()
            if not line:
                break
            t = line.decode("utf-8", "replace").rstrip()
            if t and len(self._stderr) < 200:
                self._stderr.append(t)

    def stderr_text(self) -> str:
        # Nur echte Fehler, nicht das Startprotokoll (Plugin-Meldungen u.ä.)
        bad = [l for l in self._stderr if "[ERROR]" in l or "Traceback" in l
               or "Error" in l or "error:" in l.lower()]
        return "\n".join((bad or self._stderr)[-8:]).strip()

    # -- JSON-RPC --
    def _send(self, obj: dict):
        self.proc.stdin.write((json.dumps(obj, ensure_ascii=False) + "\n").encode())

    async def call(self, method: str, params: dict, timeout: float = 120):
        self._next_id += 1
        rid = self._next_id
        fut = asyncio.get_running_loop().create_future()
        self._pending[rid] = fut
        self._send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params})
        await self.proc.stdin.drain()
        try:
            return await asyncio.wait_for(fut, timeout)
        except asyncio.TimeoutError:
            self._pending.pop(rid, None)
            raise AcpError(f"Hermes antwortet nicht auf {method} (nach {int(timeout)} s)."
                           + ("\n" + self.stderr_text() if self.stderr_text() else ""))

    def notify(self, method: str, params: dict):
        self._send({"jsonrpc": "2.0", "method": method, "params": params})

    def reply(self, rid, result: dict):
        self._send({"jsonrpc": "2.0", "id": rid, "result": result})

    def _prompt(self, blocks):
        self._next_id += 1
        fut = asyncio.get_running_loop().create_future()
        self._send({"jsonrpc": "2.0", "id": self._next_id, "method": "session/prompt",
                    "params": {"sessionId": self.session_id, "prompt": blocks}})
        self._pending[self._next_id] = fut
        self._prompts.append(fut)

    def steer_wait(self, text: str) -> bool:
        """Nur einmal pro Pause, nie session/cancel. Hermes entscheidet, wann
        der laufende Zug den Hinweis liest (ggf. erst am Werkzeug-Ende)."""
        if (not self._can_steer or self._eof or not self._prompts or self._prompts[0].done()
                or not self._prompts[-1].done() and len(self._prompts) > 1
                or not self._open_tools or not all(self._open_tools.values())
                or not self._q.empty() or self.proc.returncode is not None):
            return False
        self._prompt([{"type": "text", "text": "/steer " + text}])
        # Ab write() keine automatische Wiederholung, auch bei verlorener Antwort.
        for tid in self._open_tools:
            self._open_tools[tid] = False
        return True

    # -- Lauf: übersetzt ACP in die Ereignis-Sprache von CONSTRUCT --
    async def run(self, prompt: str, emit, allow_writes: bool = True, images=None):
        """Fährt einen Lauf und ruft emit(ereignis) für jedes Ereignis.

        Die Ereignisnamen sind dieselben, die run_claude schickt — das Frontend
        merkt keinen Unterschied zwischen den Maschinen dahinter.
        """
        # Persona für genau diesen Lauf — mit Sperre nur, wenn es überhaupt
        # zwei verschiedene gibt.
        self._soul_held = False
        if lokale_persona():
            await SOUL_LOCK.acquire()
            self._soul_held = True
        try:
            sync_soul(llmmod.split_model(self.model)[0] in LOKAL)
            return await self._run(prompt, emit, allow_writes, images)
        finally:
            self._soul_freigeben()

    def _soul_freigeben(self):
        if getattr(self, "_soul_held", False):
            self._soul_held = False
            SOUL_LOCK.release()

    async def _run(self, prompt: str, emit, allow_writes: bool, images):
        await self.start()

        await self.call("initialize", {
            "protocolVersion": 1,
            "clientCapabilities": {"fs": {"readTextFile": False, "writeTextFile": False}},
        }, timeout=90)

        resumed = False
        if self.session_id:
            try:
                await self.call("session/load", {"sessionId": self.session_id,
                                                 "cwd": self.cwd, "mcpServers": []}, timeout=120)
                resumed = True
            except AcpError:
                # Sitzung nicht mehr ladbar (Hermes-Update, aufgeräumte Datenbank,
                # anderer Rechner): statt mit einem Fehler stehen zu bleiben, neue
                # Sitzung mit dem bisherigen Verlauf als Kontext — dieselbe
                # Ehrlichkeit wie beim Maschinenwechsel (carry_over_block).
                block = _history_fallback(self.session_id)
                self.session_id = ""
                if block:
                    prompt = block + "\n\n" + prompt
                emit({"type": "text", "text":
                      "_↪ Die bisherige Hermes-Sitzung ließ sich nicht fortsetzen — "
                      "neue Sitzung, bisheriger Verlauf als Kontext übernommen._\n\n"})
        if resumed:
            # Beim Fortsetzen spielt Hermes den bisherigen Verlauf noch einmal
            # als session/update in den Strom. Ungefiltert erschiene die alte
            # Antwort als neue — sichtbar als vorangestellter Textblock, den
            # niemand angefordert hat. Alles, was VOR unserem Prompt eintrifft,
            # ist Wiederholung und wird verworfen.
            dropped = 0
            while True:
                try:
                    if self._q.get_nowait() is None:
                        break
                    dropped += 1
                except Exception:
                    break
            if dropped:
                print(f"[hermes] {dropped} Wiederholungs-Ereignisse verworfen", flush=True)
        else:
            res = await self.call("session/new", {"cwd": self.cwd, "mcpServers": []},
                                  timeout=180)
            self.session_id = (res or {}).get("sessionId") or ""
        if not self.session_id:
            raise AcpError("Hermes hat keine Sitzung geöffnet."
                           + ("\n" + self.stderr_text() if self.stderr_text() else ""))
        emit({"type": "session", "session_id": "hermes-" + self.session_id})

        if self.model:
            # Ohne Bestätigung könnte noch das Modell der vorigen Sitzung antworten.
            try:
                await self.call("session/set_model",
                                {"sessionId": self.session_id,
                                 "modelId": self.model},
                                timeout=60)
            except Exception as e:
                raise AcpError(
                    f"Hermes hat die Wahl von „{self.model}“ nicht bestätigt. "
                    "Nachricht nicht gesendet. Bitte Modell prüfen und erneut senden."
                ) from e

        blocks = _image_blocks(images) + [{"type": "text", "text": prompt}]
        for attempt in range(2):
            state = {"thinking_sent": False}
            try:
                # Der interne Folgezug soll nur berichten, keine neuen Freigaben erhalten.
                result = await self._turn(blocks, emit, allow_writes and not attempt, state)
            except AcpError as exc:
                if not state.get("compression") or str(exc) != "Internal error":
                    raise
                if not attempt and len(self._prompts) == 1 and state.get("tools"):
                    emit({"type": "text", "text": cfg.L(
                        "_Hermes fasst den Kontext zusammen. Ich warte auf den Abschluss._\n\n",
                        "_Waiting for Hermes to finish compressing the context._\n\n")})
                    if await _wait_compression(self.session_id, state["tools"]):
                        self._prompts.clear()
                        blocks = [{"type": "text", "text": _COMPRESSION_FOLLOWUP}]
                        continue
                raise AcpError(cfg.L(
                    "Kontextkomprimierung hat die Antwort unterbrochen. Bitte den Stand prüfen. "
                    "Der Auftrag wurde nicht erneut gesendet.",
                    "The context compression interrupted the reply. Check progress before continuing. "
                    "The original request was not resent.")) from exc
            # Ein erfolgreiches Zitat der Meldung ist eine normale Antwort.
            if state.get("compression"):
                emit({"type": "text", "text": state["compression"]})
            return result

    async def _turn(self, blocks, emit, allow_writes, state):
        self._prompt(blocks)
        await self.proc.stdin.drain()

        last_event = time.monotonic()
        # Wenn der ursprüngliche Zug gerade endet, kann Hermes den Hinweis
        # als eigenen Zug ausführen. Dessen Stream nicht vorzeitig schließen.
        while pending := {f for f in self._prompts if not f.done()}:
            get = asyncio.ensure_future(self._q.get())
            done, _ = await asyncio.wait({get, *pending}, timeout=60,
                                         return_when=asyncio.FIRST_COMPLETED)
            if not done:
                self._soul_freigeben()   # 60 s Stille: andere Läufe nicht länger aufhalten
                # Stille. Solange ein Werkzeug offen ist, ist das normal (langer
                # Build); OHNE offenes Werkzeug heißt lange Stille, dass der
                # Modell-Stream hängt — dann abbrechen statt ewig warten.
                get.cancel()
                if not self._open_tools and time.monotonic() - last_event > IDLE_TIMEOUT:
                    self.kill()
                    raise AcpError(
                        f"Keine Reaktion seit {int(IDLE_TIMEOUT // 60)} Minuten — "
                        "Lauf abgebrochen (Modell/Anbieter hängt?)."
                        + ("\n" + self.stderr_text() if self.stderr_text() else ""))
                continue
            if get not in done:
                get.cancel()
                continue
            msg = get.result()
            self._soul_freigeben()     # Hermes arbeitet: Persona ist eingelesen
            if msg is None:            # stdout zu Ende
                break
            last_event = time.monotonic()
            await self._handle(msg, emit, state, allow_writes)

        # Nachzügler abarbeiten. Die Abschlussmeldung eines Werkzeugs kommt oft
        # unmittelbar vor der Prompt-Antwort — bricht man hier sofort ab, bleibt
        # die Werkzeug-Anzeige in der Oberfläche für immer auf "läuft".
        while True:
            try:
                msg = self._q.get_nowait()
            except Exception:
                break
            if msg is None:
                break
            await self._handle(msg, emit, state, allow_writes)

        try:
            result, *hints = await asyncio.gather(*self._prompts)
            for hint in hints:
                if (hint or {}).get("stopReason") in ("cancelled", "refusal"):
                    raise AcpError("Nachricht nicht bestätigt; nicht erneut gesendet.")
        except AcpError as e:
            # Auch im Fehlerfall darf keine Werkzeug-Anzeige auf „läuft“
            # stehen bleiben.
            self._close_open_tools(emit, f"abgebrochen: {e}")
            raise
        # Offen gebliebene Werkzeuge schliessen. Hermes meldet den Abschluss
        # eines Werkzeugs erst im NAECHSTEN Agenten-Schritt — das letzte vor der
        # Antwort bekommt deshalb nie eine Abschlussmeldung. Ohne das hier bliebe
        # dessen Anzeige fuer immer auf "laeuft". Der Lauf ist an dieser Stelle
        # sauber beendet, das Werkzeug also gelaufen; nur seine Ausgabe kennen
        # wir nicht — und genau das steht dann auch da.
        self._close_open_tools(emit, "")
        return result

    async def finish_background(self, emit, allow_writes: bool):
        """Nach der Prompt-Antwort den Freigabekanal für laufende Helfer bedienen."""
        state = {'thinking_sent': False}
        if self._q is None:
            raise AcpError('Keine Hermes-Verbindung für Hintergrundaufgaben.')
        zuletzt = 0
        aktiv = time.monotonic()
        while True:
            try:
                stand = await asyncio.to_thread(session_tail, self.session_id, -1)
            except sqlite3.Error:
                if not zuletzt:
                    return
                stand = {'background': zuletzt}
            anzahl = stand['background']
            if anzahl != zuletzt:
                emit({'type': 'background', 'count': anzahl})
                zuletzt = anzahl
                aktiv = time.monotonic()
            if not anzahl:
                return
            if time.monotonic() - aktiv > IDLE_TIMEOUT:
                raise AcpError('Keine Rückmeldung der Hintergrundaufgaben. Bitte den Stand prüfen.')
            try:
                msg = await asyncio.wait_for(self._q.get(), timeout=1)
            except asyncio.TimeoutError:
                continue
            if msg is None:
                raise AcpError('Hermes-Verbindung während der Hintergrundarbeit beendet.')
            aktiv = time.monotonic()
            await self._handle(msg, emit, state, allow_writes)

    async def _handle(self, msg: dict, emit, state: dict, allow_writes: bool):
        """Eine eingehende Mitteilung oder Anfrage verarbeiten."""
        method = msg.get("method")

        # Anfrage DES AGENTEN — muss beantwortet werden, sonst wartet er ewig
        if "id" in msg and method:
            if method == "session/request_permission":
                params = msg.get('params') or {}
                option = (_permission_choice(params, allow_writes)
                          if params.get('sessionId', self.session_id) == self.session_id else '')
                outcome = {'outcome': 'selected', 'optionId': option} if option else {'outcome': 'cancelled'}
                self.reply(msg['id'], {'outcome': outcome})
            else:
                # Unbekanntes höflich ablehnen statt schweigen: Schweigen liesse
                # den Agenten bis zum Zeitüberlauf warten.
                self._send({"jsonrpc": "2.0", "id": msg["id"],
                            "error": {"code": -32601, "message": "not supported"}})
            await self.proc.stdin.drain()
            return

        if method != "session/update":
            return
        u = ((msg.get("params") or {}).get("update")) or {}
        kind = u.get("sessionUpdate")

        if kind == "agent_message_chunk":
            txt = ((u.get("content") or {}).get("text")) or ""
            if txt:
                if state.get("compression"):
                    emit({"type": "text", "text": state.pop("compression")})
                if txt.strip() == _COMPRESSION_BUSY and msg["params"].get("sessionId") == self.session_id:
                    state["compression"] = txt
                else:
                    emit({"type": "text", "text": friendly_failure(txt) or txt})
        elif kind == "agent_thought_chunk":
            if not state["thinking_sent"]:
                state["thinking_sent"] = True
                emit({"type": "thinking_marker"})
        elif kind == "tool_call":
            tid = u.get("toolCallId")
            if tid:
                if msg["params"].get("sessionId") == self.session_id:
                    state.setdefault("tools", set()).add(tid)
                self._open_tools[tid] = _pure_sleep(u)
            emit({"type": "tool", "id": tid,
                  "name": u.get("title") or u.get("kind") or "Werkzeug",
                  "input": _tool_input(u)})
        elif kind in ("tool_call_update", "tool_call_progress"):
            if u.get("status") in ("completed", "failed"):
                tid = u.get("toolCallId")
                self._open_tools.pop(tid, None)
                emit({"type": "tool_result", "id": tid,
                      "content": _tool_output(u)[:6000],
                      "is_error": u.get("status") == "failed"})

    def _close_open_tools(self, emit, note: str):
        for tid in list(self._open_tools):
            emit({"type": "tool_result", "id": tid,
                  "content": note or "(fertig — Hermes meldet zum letzten "
                                     "Werkzeug eines Laufs keine Ausgabe)",
                  "is_error": bool(note)})
        self._open_tools.clear()

    def cancel(self):
        """Stop-Knopf: erst höflich abbrechen; das Töten macht der Aufrufer."""
        try:
            if self.proc and self.session_id and self.proc.returncode is None:
                self.notify("session/cancel", {"sessionId": self.session_id})
        except Exception:
            pass

    def kill(self):
        try:
            if self.proc and self.proc.returncode is None:
                self.proc.kill()
        except Exception:
            pass


# Bilder in ACP-Blöcke. Der Server hat sie beim Upload schon geprüft und in
# uploads/ abgelegt; hier werden sie nur eingebettet.
_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
         ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp"}
MAX_IMAGE = 8 * 1024 * 1024      # base64 bläht um ~4/3; darüber wird der Prompt untragbar


def _image_blocks(paths) -> list:
    import base64
    out = []
    for p in (paths or []):
        try:
            f = Path(p)
            mime = _MIME.get(f.suffix.lower())
            if not mime or not f.is_file() or f.stat().st_size > MAX_IMAGE:
                continue
            out.append({"type": "image", "mimeType": mime,
                        "data": base64.b64encode(f.read_bytes()).decode("ascii")})
        except Exception:
            continue
    return out


def _history_fallback(sid: str) -> str:
    """Verlauf einer nicht mehr ladbaren Sitzung als Textblock.

    Gleiche Übergabe wie carry_over_block in server/hermes_runs.py (server/history_transfer.py):
    keine echte Fortsetzung (Werkzeug-Zustand ist weg), aber ehrlicher als ein
    Assistent ohne Gedächtnis. Die neueste Nachricht kommt immer mit.
    """
    from server import history_transfer
    return history_transfer.uebergabe(session_messages(sid, quellen=True), "h", art="ersatz")


def _permission_choice(params: dict, allow_writes: bool) -> str:
    """Welche der angebotenen Optionen der Agent bekommt.

    Der 🛡-Modus der Oberfläche entscheidet: im Plan-Modus wird alles
    Verändernde abgelehnt, sonst durchgewunken. Gesucht wird nach `kind`,
    nicht nach Beschriftung — die kann übersetzt sein.
    """
    opts = params.get("options") or []
    if allow_writes:
        # Freigabe für diese Sitzung, nie für immer. Hermes führt beide unter
        # kind allow_always (ACP kennt kein "Sitzung"); das echte "allow_always"
        # schriebe eine dauerhafte Freigabe in seine Konfiguration. Darum nach
        # optionId statt nach Reihenfolge — die steht nirgends fest.
        for o in opts:
            if o.get("optionId") == "allow_session":
                return "allow_session"
    want = ("allow_once",) if allow_writes else ("reject_once", "reject_always")
    for kind in want:
        for o in opts:
            if o.get("kind") == kind:
                return o.get("optionId") or ""
    # Keine passende Option: abbrechen, nie versehentlich dauerhaft erlauben.
    return ""


def _pure_sleep(u: dict) -> bool:
    # Der Titel ist nur eine gekürzte Vorschau. Hermes liefert den ganzen
    # Terminalbefehl als Textblock statt als rawInput.
    tool = (u.get("title") or "").partition(":")[0]
    raw = u.get("rawInput")
    if tool == "process_manage":
        return isinstance(raw, dict) and raw.get("action") == "wait"
    if tool != "terminal":
        return False
    if raw:
        if not isinstance(raw, dict) or raw.get("background"):
            return False
        command = raw.get("command")
    else:
        blocks = u.get("content") or []
        if len(blocks) != 1:
            return False
        inner = blocks[0].get("content") or {}
        text = inner.get("text") or ""
        if inner.get("type") != "text" or not text.startswith("$ "):
            return False
        command = text[2:]
    return isinstance(command, str) and bool(re.fullmatch(r"sleep[ \t]+[0-9]+(?:\.[0-9]+)?[smhd]?", command.strip()))


def _tool_input(u: dict) -> dict:
    """Was das Werkzeug bekommen hat — fürs Aufklappen in der Oberfläche."""
    raw = u.get("rawInput")
    if isinstance(raw, dict) and raw:
        return raw
    locs = [l.get("path") for l in (u.get("locations") or []) if l.get("path")]
    return {"file_path": locs[0]} if locs else {}


def _tool_output(u: dict) -> str:
    out = u.get("rawOutput")
    if isinstance(out, str) and out.strip():
        return out
    parts = []
    for c in (u.get("content") or []):
        if not isinstance(c, dict):
            continue
        inner = c.get("content") if isinstance(c.get("content"), dict) else c
        t = inner.get("text") if isinstance(inner, dict) else None
        if t:
            parts.append(str(t))
    if parts:
        return "\n".join(parts)
    return json.dumps(out, ensure_ascii=False)[:2000] if out is not None else ""


# ---------- Sitzungen (aus Hermes' Datenbank, lesend) ----------
# Über `session/list` ginge es auch, aber dafür müsste für jede Anzeige ein
# hermes-Prozess starten — beim Aufbau der Seitenleiste wären das Sekunden.
# Die Datenbank liegt lokal und wird nur lesend geöffnet.
def _db_path() -> Path:
    return Path(hermes_home()) / "state.db"


def _db():
    return sqlite3.connect(f"file:{_db_path()}?mode=ro", uri=True, timeout=3)


def _sichtbare_acp(con) -> str:
    # Neuere Gateway-Sitzungen speichern die Herkunft in created_source.
    spalten = {r[1] for r in con.execute("PRAGMA table_info(sessions)")}
    herkunft = ("(source='acp' OR (source='local' AND created_source='acp'))"
                if "created_source" in spalten else "source='acp'")
    return f"{herkunft} AND COALESCE(hidden,0)=0"


def list_sessions() -> list:
    """Hermes-Sitzungen im Format der Session-Liste (app.py mischt sie dazu)."""
    if not _db_path().exists():
        return []
    out = []
    try:
        con = _db()
        rows = con.execute(
            "SELECT id, title, cwd, model, last_activity_at, started_at, "
            "message_count, model_config, "
            "(SELECT content FROM messages m WHERE m.session_id = s.id AND m.role = 'user' "
            " ORDER BY CAST(m.id AS INTEGER) LIMIT 1) "
            f"FROM sessions s WHERE {_sichtbare_acp(con)} "
            "ORDER BY COALESCE(last_activity_at, started_at) DESC LIMIT 300").fetchall()
        con.close()
    except Exception:
        return []
    for sid, title, cwd, model, last, started, cnt, mcfg, erste in rows:
        title = (title or "").strip()
        if not title or title.startswith(CTX_OPEN):
            # Titel aus dem Kontext-Block (lokale Modelle) → die eigentliche Bitte.
            title = (strip_context(erste or "").splitlines() or [""])[0][:80]
        if not cwd:
            # Die eigene Spalte bleibt bei ACP-Sitzungen leer; der Ordner steht
            # in der Konfiguration, die beim Sitzungsstart mitgeschrieben wird.
            try:
                cwd = (json.loads(mcfg or "{}") or {}).get("cwd") or ""
            except Exception:
                cwd = ""
        out.append({
            "id": "hermes-" + sid,
            "project": "hermes",
            "cwd": cwd or "(unbekannt)",
            "title": title or "(ohne Titel)",
            "mtime": float(last or started or 0),
            "size": int(cnt or 0),
            "model": model or "",
        })
    return out


def session_model(raw: str) -> str:
    """Modell einer Sitzung als "anbieter:modell" wie in der Auswahl ("" = unbekannt).

    Ohne das bliebe beim Öffnen das zuletzt gewählte Modell stehen, oft ein
    Claude-Modell. Die nächste Nachricht hätte die Sitzung dann still an
    Claude Code übergeben, statt sie mit ChatGPT weiterzuführen (13.12.2026)."""
    if not _db_path().exists():
        return ""
    try:
        with closing(_db()) as con:
            spalten = {r[1] for r in con.execute("PRAGMA table_info(sessions)")}
            extra = [c for c in ("billing_provider", "billing_base_url") if c in spalten]
            row = con.execute(f"SELECT {', '.join(['model', 'model_config', *extra])} "
                              "FROM sessions WHERE id=?", (raw,)).fetchone()
    except Exception:
        return ""
    if not row or not row[0]:
        return ""
    model, mcfg = row[0], row[1]
    werte = dict(zip(extra, row[2:]))
    try:
        conf = json.loads(mcfg or "{}") or {}
    except Exception:
        conf = {}
    route = conf.get("_context_route") if isinstance(conf.get("_context_route"), dict) else {}
    pid = conf.get("provider") or route.get("provider") or werte.get("billing_provider") or ""
    if pid not in llmmod.PROVIDERS:
        # Eigene Endpunkte (etwa Ollama) führt Hermes als "custom": an der Adresse erkennen.
        url = (route.get("base_url") or werte.get("billing_base_url") or "").rstrip("/")
        pid = next((p for p, d in llmmod.PROVIDERS.items()
                    if url and d["base_url"].rstrip("/") == url), "")
    return f"{pid}:{model}" if pid else ""


_SID_OK = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,159}")
_DELETE_LOCK = threading.Lock()


def delete_session(sid: str) -> bool:
    """Sitzung samt Nachrichten löschen — über das CLI, das die DB-Details kennt
    (direkt in state.db zu schreiben hieße, Hermes' Schema nachzubauen)."""
    cli = hermes_bin()
    if not cli or not _SID_OK.fullmatch(sid or ""):
        return False
    try:
        import subprocess
        # Das CLI akzeptiert auch Präfixe. Nur eindeutige, exakt passende
        # Listenziele zulassen, auch bei zwei zeitgleichen Löschversuchen.
        with _DELETE_LOCK:
            home = hermes_home()
            uri = (Path(home) / "state.db").resolve().as_uri() + "?mode=ro"
            with closing(sqlite3.connect(uri, uri=True, timeout=3)) as con:
                rows = con.execute(
                    f"SELECT id, {_sichtbare_acp(con)} FROM sessions "
                    "WHERE id LIKE ? ESCAPE '\\' LIMIT 2", (sid.replace('_', r'\_') + '%',)
                ).fetchall()
                if rows != [(sid, 1)]:
                    return False
            # Ein Lauf kann während der Wartezeit auf die Sperre gestartet sein.
            from server.runs import RUNS
            if any(not r.done and r.session_id == "hermes-" + sid for r in list(RUNS.values())):
                return False
            r = subprocess.run([cli, "sessions", "delete", "--yes", sid],
                               capture_output=True, timeout=30, env=dict(os.environ, HERMES_HOME=home))
            if r.returncode != 0:
                return False
            with closing(sqlite3.connect(uri, uri=True, timeout=3)) as con:
                return con.execute("SELECT 1 FROM sessions WHERE id=?", (sid,)).fetchone() is None
    except Exception:
        return False


def session_messages(sid: str, *, quellen: bool = False) -> list:
    """Sichtbare Nachrichten. quellen=True ergänzt message_uid als "id" und markiert
    Komprimierungs-Zusammenfassungen (_compressed_summary) mit "summary" (für die Übergabe)."""
    try:
        return session_tail(sid, 0, quellen=quellen)["messages"]
    except sqlite3.Error:
        return []


_INCOMPLETE_RETRY = (
    "[System: Your previous response contained only internal reasoning and never produced a "
    "visible answer or tool call. Do not keep thinking. Produce your final answer as plain text "
    "now (or make the tool call you were planning).]"
)


def session_tail(sid: str, offset: int, *, streamed: str = "", quellen: bool = False) -> dict:
    """Nachrichten und Lesemarke aus demselben SQLite-Snapshot, nie aus Claude-Dateien."""
    with closing(_db()) as con:
        con.execute("BEGIN")
        cols = {row[1]: row[2] for row in con.execute("PRAGMA table_info(messages)")}
        key = "id" if cols.get("id", "").upper() == "INTEGER" else "CAST(id AS INTEGER)"
        active = "AND COALESCE(active,1)=1" if "active" in cols else ""
        where = f"FROM messages WHERE session_id=? {active}"
        last = con.execute(f"SELECT max({key}) {where}", (sid,)).fetchone()[0] or 0
        if streamed.strip():
            # Die nächste Antwort kann bereits gespeichert sein, bevor das UI
            # den ersten Poll schickt. Nur bis zum sichtbaren Text bestätigen.
            recent = con.execute(f"SELECT {key},content {where} AND role='assistant' "
                                 f"AND content IS NOT NULL AND content!='' ORDER BY {key} DESC LIMIT 12",
                                 (sid,))
            for anchor, text in recent:
                if text.strip() and streamed.rstrip().endswith(text.strip()):
                    last = anchor
                    break
        if offset < 0:
            offset = last
        elif offset and 'message_uid' in cols and active:
            # Hermes kann bei Komprimierung alte Nachrichten unter neuen IDs kopieren.
            anchor = con.execute(f"SELECT active,message_uid FROM messages WHERE session_id=? AND {key}=?",
                                 (sid, offset)).fetchone()
            if anchor and anchor[0] == 0 and anchor[1]:
                offset = con.execute(f"SELECT max({key}) {where} AND message_uid=?",
                                     (sid, anchor[1])).fetchone()[0] or offset
        fields = ','.join(col if col in cols else 'NULL' for col in
                          ('tool_calls', 'timestamp', 'display_kind')
                          + (('_compressed_summary', 'message_uid') if quellen else ()))
        # Hermes speichert den Wiederholungsimpuls als user ohne display_kind.
        # Auch am Poll-Rand den aktiven Vorgänger prüfen. Echte Zitate behalten.
        visible = ""
        args = ()
        if {'platform_message_id', 'finish_reason', 'display_kind'} <= cols.keys():
            previous_id = key.replace("id", "prev.id")
            current_id = key.replace("id", "messages.id")
            visible = (
                " AND CASE WHEN role='user' AND platform_message_id IS NULL AND display_kind IS NULL "
                "AND content=? THEN COALESCE((SELECT NOT (prev.role='assistant' AND "
                "prev.finish_reason='incomplete' AND COALESCE(prev.content,'')='') "
                "FROM messages prev WHERE prev.session_id=messages.session_id "
                f"{active} AND {previous_id}<{current_id} ORDER BY {previous_id} DESC LIMIT 1),1) ELSE 1 END"
            )
            args = (_INCOMPLETE_RETRY,)
        rows = con.execute(f"SELECT role,content,{fields} {where} AND {key}>? "
                           f"AND role IN ('user','assistant') {visible} ORDER BY {key}",
                           (sid, offset, *args)).fetchall()
        session_cols = {row[1] for row in con.execute("PRAGMA table_info(sessions)")}
        count = 0
        if {'parent_session_id', 'source', 'ended_at'} <= session_cols:
            count = con.execute("SELECT count(*) FROM sessions WHERE parent_session_id=? "
                                "AND source='subagent' AND ended_at IS NULL", (sid,)).fetchone()[0]
        pending = False
        report_status = None
        if {'display_kind', 'finish_reason'} <= cols.keys():
            # Zwischen Rückkehr der Helfer und Abschlussantwort arbeitet der Hauptagent.
            marker = con.execute("SELECT display_kind, CASE WHEN display_kind='async_delegation_complete' "
                                 "THEN instr(content, 'Edit approval denied by ACP client') END "
                                 f"{where} AND ((role='user' AND "
                                 "COALESCE(display_kind,'') != 'process_complete') OR "
                                 "(role='assistant' AND finish_reason IS NOT NULL AND "
                                 "finish_reason NOT IN ('tool_calls','tool_use') AND "
                                 "(finish_reason!='incomplete' OR COALESCE(content,'')!=''))) "
                                 f"{visible} ORDER BY {key} DESC LIMIT 1", (sid, *args)).fetchone()
            pending = bool(marker and marker[0] == 'async_delegation_complete')
            if pending and not count and marker[1]:
                pending = False
                report_status = 'blocked'
            elif pending and not count and 'timestamp' in cols:
                # Die Abschlussmeldung kann ohne weiteren Modellaufruf gespeichert bleiben.
                # Nur die Anzeige begrenzen. Der Cursor holt spätere Antworten weiterhin ab.
                aktivitaet = con.execute(f"SELECT timestamp {where} ORDER BY {key} DESC LIMIT 1",
                                         (sid,)).fetchone()[0]
                if isinstance(aktivitaet, (int, float)):
                    pending = time.time() - aktivitaet < 120
                    if not pending:
                        report_status = 'missing'
    return {"offset": last, "messages": _display_messages(rows, quellen=quellen), "background": count,
            "pending": pending, "reportStatus": report_status}


def _display_messages(rows, *, quellen: bool = False):
    msgs = []
    for row in rows:
        role, content, tool_calls, ts, kind = row[:5]
        if kind in ('async_delegation_complete', 'process_complete'):
            continue
        text = (content or "").strip()
        if role == "user":
            if text == _COMPRESSION_FOLLOWUP:
                continue
            text = strip_context(text)
        elif role == "assistant":
            text = friendly_failure(text) or text
        if role == "assistant" and not text and tool_calls:
            names = []
            try:
                names = [c.get("function", {}).get("name") or c.get("name")
                         for c in json.loads(tool_calls)]
            except Exception:
                pass
            names = [n for n in names if n]
            text = "🔧 " + ", ".join(names) if names else "🔧 Werkzeug"
        if not text:
            continue
        m = {"role": "user" if role == "user" else "assistant", "text": text}
        if isinstance(ts, (int, float, str)) and ts:
            m["ts"] = ts                   # Unix-Sekunden (oder ISO-Text)
        if quellen:
            summary, uid = row[5:7]
            if summary:
                m["summary"] = True        # strukturiertes Merkmal, nicht am Wortlaut erkannt
            if isinstance(uid, str) and uid:
                m["id"] = uid
        msgs.append(m)
    return msgs
