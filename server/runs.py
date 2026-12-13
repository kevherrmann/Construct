"""Entkoppelte Läufe mit dem claude-CLI: starten, streamen, einwerfen,
Nachlauf, Benachrichtigung wenn ein langer Lauf unbeobachtet fertig wird.
"""
import asyncio
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path

from server import attach, core, run_recovery, run_wait
from server import config as cfg
from server import genui
from server import telegram_bot as tgmod
from server import tickets as tickmod
from server.prozess import kennung as _kennung

from server.core import (BASE_DIR, LIMIT_HIT, claude_bin, claude_env, extract_text,
                         frischer_systemprompt, friendly_claude_error, load_persona, note_rate_limit,
                         persona_datei)
from server.run_events import _ergebnis_ereignis, _helfer_ereignis, _werkzeug_ereignis
from server.sessions import SID_RE, complete_offset, model_short
from server.team.chat import ohne_marke


# Bestehende Einstiegspunkte für Aufrufer und Tests beibehalten.
_wartet = run_wait._wartet
_reine_pause = run_wait._reine_pause
_Leser = run_recovery._Leser
_zeit = run_recovery._zeit
_nachlesen = run_recovery._nachlesen
aufnehmen = run_recovery.aufnehmen


# ---------- Entkoppelte Läufe (überleben Verbindungsabbruch/Reload) ----------
# claude läuft als Hintergrund-Task, die Ausgabe wird server-seitig gepuffert.
# Ein Client verbindet sich per run_id, bekommt erst den Backlog (Replay) und dann
# live weiter. Trennt der Browser (Reload/Schlaf/Netz), läuft der Task einfach
# weiter; beim Wiederverbinden wird alles nachgespielt. (Single-Worker-Annahme:
# der Zustand lebt im Prozess -> uvicorn mit EINEM Worker betreiben.)
RUNS = {}            # run_id -> Run


RUN_TTL = 900        # fertige Läufe nach 15 min vergessen


SSE_HEADERS = {
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
    "Connection": "keep-alive",
}


class Run:
    def __init__(self, run_id, cwd, session_id=None, model="", initial_prompt=""):
        self.id = run_id
        self.cwd = cwd
        self.model = model               # gewähltes Modell ("" = Konto-Standard)
        self.session_id = session_id     # füllt sich aus dem init-Event von claude
        self.initial_prompt = initial_prompt  # erste Nachricht (geht via stdin rein)
        self.events = []                 # gepufferte SSE-Events (Backlog für Replay)
        self.subs = set()                # aktive Abonnenten-Queues (Live-Clients)
        self.done = False
        self.proc = None
        self.task = None
        self.started = time.time()
        self.finished_at = None
        self.stdin_closed = False        # nach dem result nimmt der Lauf nichts mehr an
        # Hintergrundaufgaben, die claude selbst gestartet hat (Bash mit
        # run_in_background, Agenten). Solange hier etwas steht, bleibt der
        # Prozess nach dem Ergebnis am Leben — siehe Nachlauf in run_claude.
        self.hintergrund = {}            # task_id -> Beschreibung
        self.helfer = set()              # tool_use_ids gestarteter Helfer (Agent/Task)
        self.nachlauf = False            # Zug fertig, Prozess wartet auf den Hintergrund
        self.nachlauf_wecker = None      # beendet den Nachlauf nach NACHLAUF_MAX
        self.abgeraeumt = False          # Nachlauf abgelaufen, der Server hat claude beendet
        self.zug_offen = False           # laeuft gerade ein Zug (fuer "neuer_zug")
        self.last_text = ""              # Text des letzten Turns (für Telegram-Notify)
        self.notify_always = False       # geplante Aufgaben melden sich immer per Telegram
        self.task_title = ""             # Titel der geplanten Aufgabe (für die Meldung)
        # Ticket-Board (server/tickets.py): Commits dieses Laufs werden zu einer
        # Karte. git_befehle merkt sich Bash-Aufrufe mit `git commit`, bis ihr
        # Ergebnis kommt; board_ticket ist die Karte, an die weitere Commits gehen.
        self.git_befehle = {}            # tool_use_id -> (Befehl, Startzeit)
        self.board_ticket = None
        self.letzte_uuid = ""            # zuletzt angenommene Nachricht von Kevin (Sprung vom Board)
        self.marke_ab = 0                # bis wohin last_text schon auf [[firma: …]] gelesen ist
        # Team-Modus (server/team/): Läufe, die einem Mitarbeiter gehören, also
        # Züge in einem Auftrag. Im Chat bleibt alles leer.
        self.agent_slug = ""             # gehört der Lauf einem Mitarbeiter?
        self.auftrag_id = ""             # läuft er in einem Auftrag?
        self.bus_token = ""              # Einmal-Token für den Firmen-Bus
        self.persona_datei = None        # Systemprompt-Datei dieses Laufs (core.persona_datei)
        # Lebenszeichen für die Hänger-Erkennung — MONOTON, nicht Wanduhr: time.time()
        # springt nach einem Standby des Rechners um die Schlafzeit nach vorn,
        # und zwei Züge galten als "30 Minuten still", die sechs Minuten alt waren
        # (05.09.2026 in FACTORIA). CLOCK_MONOTONIC zählt den Standby unter Linux
        # nicht mit.
        self.letztes_ereignis = time.monotonic()
        self.cost_usd = 0.0              # echte Kosten aus dem result-Ereignis
        # Wie viel vom Systemprompt aus dem Zwischenspeicher kam: nur damit lässt
        # sich belegen, ob eine Änderung am Prompt das Zwischenspeichern
        # verbessert oder kaputt macht.
        self.cache_read = 0
        self.cache_write = 0
        self.frisch = 0
        self.fehler = ""                 # letzte Fehlermeldung (Limit, Login, Absturz)
        self.limit_bis = 0               # Nutzungslimit gerissen: ab wann es weitergeht
        self.bus_calls = 0               # geroutete Nachrichten dieses Zuges
        self.bus_letztes = ""            # welches Werkzeug das war (für die Fehlermeldung)
        self.bus_ziele = []              # wen er in diesem Zug schon beauftragt hat
        self.gesagt_ab = 0               # bis wohin last_text schon im Auftragsprotokoll steht
        # Unterbrechen statt abschießen (Stop-Knopf, „Jetzt senden“): claude bekommt
        # ein interrupt über stdin und schließt den Zug selbst mit einem result ab.
        # "stop" = danach ist Schluss, "jetzt" = eine Nachricht wartet schon im
        # Prozess, er macht mit ihr weiter.
        self.unterbrechung = ""
        # Werkzeuge des Zuges, die gerade laufen (ohne die der Helfer): woran
        # einwerfen() erkennt, dass Cody nur wartet — siehe nur_am_warten().
        self.offen = {}                  # tool_use_id -> (Name, Eingabe, Start monoton)
        self.stopped = False             # Stop-Knopf gedrückt: keine Telegram-Meldung
        self.gestoppt_gemeldet = False

    def emit(self, ev):
        self.letztes_ereignis = time.monotonic()
        if ev.get("type") == "text":
            # hier statt in run_claude, damit auch Hermes-Läufe eine
            # Telegram-Zusammenfassung (maybe_notify) bekommen
            self.last_text += ev.get("text", "")
        elif ev.get("type") == "error":
            # Für den Dispatcher der Firma: ein Zug, der mit Fehler endete, ist
            # kein "stiller Zug" — und ein gerissenes Limit ist gar kein Fehler
            # des Mitarbeiters, sondern eine Wartezeit.
            self.fehler = str(ev.get("message") or "")
            if LIMIT_HIT["resets_at"] > time.time() and "Nutzungs-Limit" in self.fehler:
                self.limit_bis = LIMIT_HIT["resets_at"]
        elif ev.get("type") == "tool":
            if self.last_text and not self.last_text.endswith("\n"):
                # Zwischen zwei Textblöcken lag ein Werkzeugaufruf. Ohne Trenner klebte
                # im Verlauf "Ich schau erst nach.Passt, ich baue." zusammen.
                self.last_text += "\n\n"
            befehl = str((ev.get("input") or {}).get("command") or "")
            if ev.get("name") == "Bash" and tickmod.ist_commit_befehl(befehl):
                self.git_befehle[ev.get("id")] = (befehl, time.time())
        elif ev.get("type") == "tool_result" and ev.get("id") in self.git_befehle:
            befehl, seit = self.git_befehle.pop(ev.get("id"))
            if not ev.get("is_error"):
                _commit_buchen(self, befehl, ev.get("content") or "", seit)
        # aufeinanderfolgende Text-Events zusammenfassen -> Puffer/Replay schlank
        if ev.get("type") == "text" and self.events and self.events[-1].get("type") == "text":
            # NEUES Objekt statt += am alten: ein Client, der gerade den Rückstand
            # nachspielt, hält Verweise auf die alten Objekte — in-place
            # angehängter Text käme bei ihm doppelt an (einmal im Rückstand, einmal
            # live aus der Warteschlange).
            alt = self.events[-1]
            self.events[-1] = {**alt, "text": alt.get("text", "") + ev.get("text", "")}
        else:
            self.events.append(ev)
        for q in list(self.subs):
            q.put_nowait(ev)

    def finish(self):
        self.done = True
        self.finished_at = time.time()
        if self.persona_datei:
            # claude liest sie nur beim Start
            self.persona_datei.unlink(missing_ok=True)
            self.persona_datei = None
        for q in list(self.subs):
            q.put_nowait(None)


def gc_runs():
    now = time.time()
    for rid in [r for r, run in RUNS.items()
                if run.done and run.finished_at and now - run.finished_at > RUN_TTL]:
        RUNS.pop(rid, None)


# ---------- Telegram-Benachrichtigung (wenn ein langer Lauf unbeobachtet fertig wird) ----------
# Eingerichtet wird Telegram unter ⚙ Einstellungen (telegram_bot.py).
NOTIFY_MIN_SECS = int(os.environ.get("CODY_NOTIFY_MIN_SECS", "90"))


def maybe_notify(run):
    """Nach Lauf-Ende: Telegram-Ping, wenn (a) geplante Aufgabe oder (b) der Lauf
    lange lief UND gerade niemand im Browser zuschaut (run.subs leer)."""
    conf = tgmod.load_conf()
    if not (conf["enabled"] and conf["token"] and conf["chat_id"]):
        return
    if not run.notify_always and not conf["notify"]:
        return
    dur = time.time() - run.started
    if not run.notify_always and (dur < NOTIFY_MIN_SECS or run.subs):
        return
    mins, secs = divmod(int(dur), 60)
    # Die Markerzeile ([[firma: …]]) ist für den Server, nicht fürs Telefon.
    tail = ohne_marke(run.last_text.strip())[-600:]
    head = (cfg.L("🤖 Geplante Aufgabe erledigt", "🤖 Scheduled task done") if run.notify_always
            else cfg.L(f"✅ {cfg.assistant_name()} ist fertig", f"✅ {cfg.assistant_name()} is done"))
    msg = f"{head} ({mins} m {secs} s, {os.path.basename(run.cwd or '?')})"
    if run.notify_always and run.task_title:
        msg += f" — {run.task_title}"
    if tail:
        msg += f":\n\n{tail}"
    threading.Thread(target=tgmod.send_owner, args=(msg,), daemon=True).start()


def stdin_message(prompt: str) -> bytes:
    """Eine User-Nachricht im stream-json-Eingabeformat von claude."""
    return (json.dumps({
        "type": "user",
        "message": {"role": "user", "content": [{"type": "text", "text": prompt}]},
    }, ensure_ascii=False) + "\n").encode()


def nur_am_warten(run) -> bool:
    """Läuft gerade nur Warten? Laufen mehrere Werkzeuge parallel, müssen alle
    warten, sonst bräche der Abbruch die Arbeit daneben mit ab."""
    return bool(run.offen) and all(_wartet(*w) for w in run.offen.values())


def stdin_unterbrechen() -> bytes:
    """Steueranfrage an claude: den laufenden Zug abbrechen. Der Prozess bleibt
    am Leben und nimmt danach weitere Nachrichten an (geprüft mit 2.1.296: ein
    laufendes Bash bricht sofort ab, das result trägt terminal_reason
    "aborted_tools" bzw. "aborted_streaming")."""
    return (json.dumps({"type": "control_request", "request_id": f"stop-{uuid.uuid4().hex[:8]}",
                        "request": {"subtype": "interrupt"}}) + "\n").encode()


def is_pdf(path) -> bool:
    return str(path).lower().endswith(".pdf")


def is_image(path) -> bool:
    return attach.kind_of(Path(str(path)).suffix) == "image"


def file_note(files) -> str:
    """Hinweisblock für hochgeladene Dateien außer Bildern (PDFs, Office, Text …).

    Beim Upload wurde für PDFs und Office-Dateien ein Textauszug daneben gelegt;
    den soll das Modell zuerst lesen — die PDF selbst rendert das Read-Tool
    seitenweise als Bild, das kostet ein Vielfaches an Tokens, und eine .odt
    kann es gar nicht öffnen.
    """
    lines = []
    auszug = False
    for p in files:
        txt = Path(str(p) + ".txt")
        if txt.is_file():
            auszug = True
            lines.append(cfg.L(f"[Vom Nutzer hochgeladene Datei: {p} — Textauszug: {txt}]",
                               f"[File uploaded by the user: {p} — text extract: {txt}]"))
        elif is_pdf(p):
            lines.append(cfg.L(f"[Vom Nutzer hochgeladene PDF: {p} — kein Text extrahierbar, "
                               "vermutlich gescannt]",
                               f"[PDF uploaded by the user: {p} — no extractable text, "
                               "probably scanned]"))
        else:
            lines.append(cfg.L(f"[Vom Nutzer hochgeladene Datei: {p}]",
                               f"[File uploaded by the user: {p}]"))
    if auszug:
        lines.append(cfg.L("(Lies zuerst den Textauszug mit dem Read-Tool; die Datei selbst nur, "
                           "wenn Layout oder Bilder wichtig sind.)",
                           "(Read the text extract with the Read tool first; open the file itself "
                           "only if layout or images matter.)"))
    return "\n".join(lines)


def build_prompt(text: str, images) -> str:
    """User-Text + Hinweise auf hochgeladene Dateien (Bilder, PDFs, alles andere) kombinieren."""
    prompt = (text or "").strip()
    imgs = [p for p in (images or []) if is_image(p)]
    files = [p for p in (images or []) if not is_image(p)]
    if imgs:
        img_lines = "\n".join(cfg.L(f"[Vom Nutzer hochgeladenes Bild: {p}]",
                                     f"[Image uploaded by the user: {p}]") for p in imgs)
        prompt = (f"{prompt}\n\n{img_lines}\n"
                  + cfg.L("(Bitte sieh dir die Bild-Datei(en) mit dem Read-Tool an.)",
                          "(Please look at the image file(s) with the Read tool.)")).strip()
    if files:
        prompt = f"{prompt}\n\n{file_note(files)}".strip()
    return prompt


def _claude_offset(sid):
    if sid and SID_RE.fullmatch(sid):
        try:
            path = next(PROJECTS_DIR.glob(f"*/{sid}.jsonl"), None)
            if path:
                with path.open("rb") as fh:
                    return complete_offset(fh)
        except OSError:
            pass  # Noch keine lesbare Mitschrift: regulärer Abgleich im Browser.
    return None


async def run_claude(run, cmd):
    """Hintergrund-Task: schreibt Events in den Run-Puffer (NICHT an einen Client)."""
    stderr_chunks = []

    async def drain_stderr(stream):
        # stderr parallel leeren — sonst blockiert claude, wenn der Puffer volläuft
        while True:
            d = await stream.read(4096)
            if not d:
                break
            if len(stderr_chunks) < 256:
                stderr_chunks.append(d)

    if not claude_bin():
        run.emit({"type": "error", "message":
                  "⚠ Claude Code ist auf diesem Rechner nicht installiert. "
                  "Entweder unten links im 🧠-Menü ein anderes Modell wählen "
                  "(ChatGPT, Gemini …) oder Claude Code nachinstallieren: "
                  "<code>npm install -g @anthropic-ai/claude-code</code>"})
        run.stdin_closed = True
        run.finish()
        return

    env = claude_env()
    # Mit dem alten Langzeit-Token lässt claude die Chrome-Werkzeuge stumm weg.
    mit_token = "--chrome" in cmd and bool(env.get("CLAUDE_CODE_OAUTH_TOKEN"))
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=run.cwd,
            env=env,
            limit=64 * 1024 * 1024,   # große stream-json-Zeilen (Tool-Ergebnisse)
        )
        run.proc = proc
        merken(run, cmd[0])
        # Erste Nachricht über stdin einspeisen; die Leitung bleibt offen, damit
        # Kevin dem laufenden Cody weitere Nachrichten nachschieben kann (Inject).
        proc.stdin.write(stdin_message(run.initial_prompt))
        await proc.stdin.drain()
        stderr_task = asyncio.create_task(drain_stderr(proc.stderr))
        thinking_sent = False
        got_error = False
        while True:
            try:
                raw = await proc.stdout.readline()
            except ValueError:
                print("[run] zeile > limit, übersprungen", flush=True)
                continue
            if not raw:
                break  # EOF — Prozess fertig
            line = raw.decode("utf-8", "replace").strip()
            if not line:
                continue
            try:
                ev = json.loads(line)
            except Exception:
                continue
            t = ev.get("type")
            if (t in ("assistant", "stream_event") and not run.zug_offen
                    and not ev.get("parent_tool_use_id")):
                # Der erste Inhalt eines Zuges. Kommt er im Nachlauf — also
                # ohne dass Kevin etwas geschickt hat — hat eine
                # Hintergrundaufgabe den Zug ausgeloest, und die Oberflaeche
                # braucht eine neue Sprechblase dafuer. Schritte eines Helfers
                # im Hintergrund (parent_tool_use_id) sind kein neuer Zug.
                run.zug_offen = True
                if run.nachlauf:
                    run.nachlauf = False
                    run.emit({"type": "neuer_zug"})
            if t == "system" and ev.get("subtype") == "init":
                run.session_id = ev.get("session_id", run.session_id)
                run.emit({"type": "session", "session_id": run.session_id})
                merken(run)
                if mit_token and _ohne_chrome(run.session_id, ev):
                    run.emit({"type": "ohne_chrome"})
            elif t == "system" and ev.get("subtype") == "background_tasks_changed":
                # Die eine verlaessliche Liste: claude schickt sie bei jedem
                # Start und Ende einer Hintergrundaufgabe komplett.
                run.hintergrund = {x.get("task_id"): x.get("description") or x.get("task_type") or "?"
                                   for x in (ev.get("tasks") or []) if x.get("task_id")}
                run.emit({"type": "background", "count": len(run.hintergrund)})
            elif t == "system" and str(ev.get("subtype") or "").startswith("task_"):
                helfer = _helfer_ereignis(run, ev)
                if helfer:
                    run.emit(helfer)
            elif t == "system" and ev.get("subtype") == "permission_denied":
                # Der Modus hat ein Werkzeug nicht erlaubt (default/plan). Headless
                # kann niemand nachgeben; die Oberfläche zeigt, warum es scheiterte.
                run.emit({"type": "verweigert", "id": ev.get("tool_use_id"),
                          "name": str(ev.get("tool_name") or "?")})
            elif t == "rate_limit_event":
                note_rate_limit(ev)
            elif t == "stream_event":
                e = ev.get("event", {})
                if e.get("type") == "content_block_delta":
                    d = e.get("delta", {})
                    if d.get("type") == "text_delta":
                        run.emit({"type": "text", "text": d.get("text", "")})
            elif t == "assistant":
                for block in ev.get("message", {}).get("content", []):
                    if not isinstance(block, dict):
                        continue
                    if block.get("type") == "thinking" and not thinking_sent:
                        thinking_sent = True
                        run.emit({"type": "thinking_marker"})
                    elif block.get("type") == "tool_use":
                        if not ev.get("parent_tool_use_id"):
                            run.offen[block.get("id")] = (block.get("name") or "", block.get("input"),
                                                          time.monotonic())
                        run.emit(_werkzeug_ereignis(block, ev.get("parent_tool_use_id")))
            elif t == "user":
                content = ev.get("message", {}).get("content")
                _nutzer_merken(run, ev, content)
                if isinstance(content, list):
                    for block in content:
                        if isinstance(block, dict) and block.get("type") == "tool_result":
                            if not ev.get("parent_tool_use_id"):
                                run.offen.pop(block.get("tool_use_id"), None)
                            run.emit(_ergebnis_ereignis(block, ev.get("parent_tool_use_id")))
            elif t == "result":
                run.session_id = ev.get("session_id", run.session_id)
                run.offen.clear()
                art, run.unterbrechung = run.unterbrechung, ""
                if art == "jetzt":
                    # Unterbrochen für eine Nachricht, die schon im Prozess
                    # wartet: weder Fehler noch Zugende. Die Antwort darauf kommt
                    # gleich hier; ihre Sprechblase hat user_inject schon geöffnet.
                    run.zug_offen = False
                    continue
                # Stop-Knopf: claude hat den Zug abgebrochen (oder war gerade von
                # selbst fertig, dann zählt das Ergebnis ganz normal).
                gestoppt = art == "stop" and str(ev.get("terminal_reason") or "").startswith("aborted")
                # Fehler-Resultate (Limit erreicht, Login abgelaufen, …) wurden
                # früher verschluckt -> jetzt sichtbar machen.
                res_text = ev.get("result") if isinstance(ev.get("result"), str) else ""
                if gestoppt:
                    got_error = True
                    run.gestoppt_gemeldet = True
                    run.emit({"type": "error", "message": "⏹ Gestoppt."})
                elif ev.get("is_error") or ev.get("subtype") not in (None, "success"):
                    got_error = True
                    run.emit({"type": "error",
                              "message": friendly_claude_error(
                                  res_text or str(ev.get("subtype") or "Unbekannter Fehler"))})
                u = ev.get("usage") or {}
                ctx = ((u.get("input_tokens") or 0)
                       + (u.get("cache_read_input_tokens") or 0)
                       + (u.get("cache_creation_input_tokens") or 0))
                run.cache_read = u.get("cache_read_input_tokens") or 0
                run.cache_write = u.get("cache_creation_input_tokens") or 0
                run.frisch = u.get("input_tokens") or 0
                # total_cost_usd ist die einzige echte Geldzahl im System — die
                # Firma zeigt sie je Auftrag an, also mitnehmen statt wegwerfen.
                run.cost_usd = ev.get("total_cost_usd") or 0.0
                if not run.agent_slug and not gestoppt:
                    _firma_marke(run)
                # `run.model` ist nur die AUSWAHL — bei "Standard" ist sie leer,
                # und ein Alias wie "fable" sagt nicht, welches Fable lief.
                # `modelUsage` im Ergebnis nennt die tatsaechlich benutzte ID
                # (gemessen: {"claude-fable-5-1": {...}}). Die ist gemeint, wenn
                # in der Oberflaeche ein Modell steht.
                echt = ""
                for mid in (ev.get("modelUsage") or {}):
                    echt = model_short(mid)
                    if echt:
                        break
                run.emit({
                    "type": "stats",
                    "duration_ms": ev.get("duration_ms"),
                    "out": u.get("output_tokens") or 0,
                    "ctx": ctx,
                    "cache_read": run.cache_read,
                    "cost": run.cost_usd,
                    "model": echt or run.model,
                })
                run.zug_offen = False
                if run.hintergrund and not run.auftrag_id and not art:
                    # NACHLAUF. Der Zug ist fertig, aber claude hat noch
                    # Hintergrundaufgaben laufen. Bleibt stdin offen, bleibt
                    # der Prozess am Leben und meldet sich von selbst wieder,
                    # sobald eine fertig ist (gemessen 04.09.2026: nach einem
                    # `sleep 15` im Hintergrund kam 14 s nach dem ersten
                    # result ein zweites, mit der Nachlieferung). Vorher wurde
                    # stdin hier immer geschlossen — und mit dem Prozess starb
                    # jede Hintergrundaufgabe, ohne dass jemand es merkte:
                    # "du kannst mich nachtraeglich nicht mehr anschreiben".
                    #
                    # Schreibt Kevin in dieser Zeit, geht seine Nachricht per
                    # /api/inject in DIESEN Prozess statt per --resume in einen
                    # zweiten auf derselben Sitzung. Züge in einem Auftrag bleiben
                    # außen vor: dort wartet der Dispatcher auf das Prozessende.
                    #
                    # Die Frist zählt ab diesem Zugende. Früher zählte sie ab
                    # Laufbeginn: nach einem Zug über 30 Minuten gab es keinen
                    # Nachlauf, stdin ging zu, claude blieb trotzdem für seine
                    # Hintergrundaufgabe da, und Kevins Nachrichten hingen in der
                    # Warteschlange (21.10.2026, Construct3D).
                    run.nachlauf = True
                    run.emit({"type": "nachlauf", "tasks": list(run.hintergrund.values())})
                    run.emit({"type": "done", "session_id": run.session_id})
                    if run.nachlauf_wecker:
                        run.nachlauf_wecker.cancel()
                    run.nachlauf_wecker = asyncio.get_running_loop().call_later(
                        NACHLAUF_MAX, _nachlauf_beenden, run)
                else:
                    # Turn fertig -> stdin schließen, claude beendet sich sauber.
                    # (Mid-Turn-Injections sind zu diesem Zeitpunkt schon in den
                    # Turn eingeflossen; spätere Nachrichten laufen über
                    # --resume weiter.)
                    if run.nachlauf:
                        run.emit({"type": "nachlauf_ende"})
                    run.nachlauf = False
                    run.stdin_closed = True
                    offset = await asyncio.to_thread(_claude_offset, run.session_id)
                    run.emit({"type": "done", "session_id": run.session_id, "offset": offset})
                    try:
                        proc.stdin.close()
                    except Exception:
                        pass
        await proc.wait()
        try:
            await asyncio.wait_for(stderr_task, timeout=5)
        except Exception:
            stderr_task.cancel()
        if proc.returncode and not run.done and not got_error and not run.abgeraeumt:
            err = b"".join(stderr_chunks).decode("utf-8", "replace").strip()
            print(f"[run] claude exit={proc.returncode}: {err[:500]}", flush=True)
            run.emit({"type": "error",
                      "message": friendly_claude_error(err[:1500] or f"claude beendet mit Code {proc.returncode}")})
    except asyncio.CancelledError:
        # Stop-Button, wo Unterbrechen nicht geht (Nachlauf, Züge der Firma,
        # claude reagiert nicht): Prozess beenden.
        print("[run] gestoppt", flush=True)
        run.stopped = True
        if run.proc:
            _beenden(run.proc)
        if not run.gestoppt_gemeldet:
            run.emit({"type": "error", "message": "⏹ Gestoppt."})
        raise
    except Exception as e:
        print(f"[run] fehler: {type(e).__name__}: {e}", flush=True)
        run.emit({"type": "error", "message": f"Server-Fehler: {e}"})
    finally:
        vergessen(run.id)
        run.stdin_closed = True
        if run.bus_token:
            # Der Firmen-Bus nimmt von diesem Zug nichts mehr an.
            from server.team import engine
            engine.BUS_TOKENS.pop(run.bus_token, None)
        if run.nachlauf:
            # claude ist gegangen, waehrend noch Hintergrundaufgaben offen
            # waren (von selbst oder abgeschossen). Ohne diese Meldung bleibt
            # die Oberflaeche im Nachlauf haengen.
            run.nachlauf = False
            run.emit({"type": "nachlauf_ende", "incomplete": not run.stopped})
        run.finish()
        if not run.stopped and not run.agent_slug:
            # Züge der Firma melden sich nicht einzeln — sonst pingt jeder Schritt
            # das Telefon.
            maybe_notify(run)


def _nutzer_merken(run, ev, content):
    """Kevins Nachricht ist angenommen (claude meldet sie dank
    --replay-user-messages samt uuid zurück): gemerkt für den Sprung vom Board
    an die Stelle im Chat."""
    uuid = ev.get("uuid")
    if not uuid or ev.get("parent_tool_use_id") or ev.get("isSynthetic"):
        return
    text = extract_text(content).strip()
    # Tool-Ergebnisse (kein Text) und Meldungen des Systems (Hintergrundaufgabe
    # fertig, <task-notification> …) sind keine Nachricht von Kevin.
    if text and not text.startswith("<") and not text.startswith("Caveat"):
        run.letzte_uuid = uuid


def _commit_buchen(run, befehl, ausgabe, seit=None):
    """Der Lauf hat committet: der Commit kommt aufs Board. Fehler hier stören
    den Lauf nie — das Board ist Buchhaltung."""
    try:
        if not cfg.load_settings()["tiles"]["tickets"]:
            return
        nr = tickmod.commit_buchen(ausgabe, befehl, run.cwd, session=run.session_id or "",
                                   uuid=run.letzte_uuid, von=run.agent_slug, auftrag=run.auftrag_id,
                                   ticket=run.board_ticket, seit=seit)
        if nr:
            run.board_ticket = nr
            run.emit({"type": "tickets", "nr": nr})
    except Exception as e:
        print(f"[tickets] Commit nicht gebucht: {type(e).__name__}: {e}", flush=True)


def _firma_marke(run):
    """Der Zug ist fertig: endet die Antwort mit `[[firma: …]]`, geht die Aufgabe
    an die Firma (server/team/chat.py). Fehler hier stören den Lauf nie."""
    try:
        neu = run.last_text[run.marke_ab:]
        run.marke_ab = len(run.last_text)
        if not run.session_id or "[[" not in neu:
            return
        from server.team import chat as teamchat
        from server.team.engine import AuftragFehler
        # Geprüft wird hier am Zugende, also zählt auch ein Schalter, der mitten im
        # Zug umgelegt wurde. Aus: nicht verwerfen, sondern zum Nachreichen merken.
        if not cfg.load_settings()["team"]["aktiv"]:
            u = teamchat.zurueckhalten(neu, run.session_id, run.cwd)
            if u:
                run.emit({"type": "firma_aus", "session_id": run.session_id, "uebergabe": u})
            return
        try:
            t = teamchat.uebergeben(neu, run.session_id, run.cwd)
        except AuftragFehler as e:
            print(f"[firma] Übergabe: {e}", flush=True)
            return
        if t:
            run.emit({"type": "firma", "auftrag": t["id"]})
    except Exception as e:
        print(f"[firma] Übergabe fehlgeschlagen: {type(e).__name__}: {e}", flush=True)


# So lange darf ein Prozess nach seinem Zug hoechstens auf Hintergrundaufgaben
# warten. Ein `tail -f` im Hintergrund wuerde ihn sonst fuer immer festhalten.
NACHLAUF_MAX = 1800


def _nachlauf_beenden(run):
    """Wecker: der Nachlauf ist abgelaufen, der Prozess soll gehen."""
    if run.done or run.stdin_closed or not run.nachlauf:
        return
    print(f"[run] Nachlauf nach {NACHLAUF_MAX} s beendet, "
          f"{len(run.hintergrund)} Hintergrundaufgabe(n) offen", flush=True)
    run.nachlauf = False
    run.stdin_closed = True
    run.emit({"type": "nachlauf_ende", "incomplete": True})
    try:
        run.proc.stdin.close()
    except Exception:
        pass
    # Ohne stdin geht claude trotzdem nicht: er wartet auf seine Hintergrund-
    # aufgaben und fängt nach ihrer Meldung einen neuen Zug an, den niemand mehr
    # erreicht (gemessen 21.10.2026, claude 2.1.304).
    asyncio.get_running_loop().call_later(STOP_FRIST, _nachlauf_abraeumen, run)


def _nachlauf_abraeumen(run):
    """Wecker nach dem Nachlauf: ist claude noch da, bekommt er SIGTERM. Darauf
    geht er sofort und nimmt seine Hintergrund-Shells mit (gemessen 21.10.2026)."""
    if run.done or not run.proc or run.proc.returncode is not None:
        return
    run.abgeraeumt = True
    try:
        run.proc.terminate()
    except Exception:
        pass


# So lange bekommt claude, um einer Unterbrechung nachzukommen, bevor der
# Prozess wie früher hart beendet wird.
STOP_FRIST = 10

# So lange hat claude nach SIGTERM, um selbst zu gehen (gemessen: unter 1 s).
KILL_FRIST = 3


def _beenden(proc):
    """claude beenden: erst SIGTERM, und nur wenn er dann noch da ist, SIGKILL.

    Früher gleich SIGKILL. Auf SIGTERM nimmt claude aber seine Hintergrund-Shells
    mit (gemessen 21.10.2026) und schreibt das Ende des Zugs noch in die
    Mitschrift; nach SIGKILL lief etwa ein im Hintergrund gestarteter
    Entwicklungsserver ohne Besitzer weiter. Unter Windows ist beides dasselbe.
    """
    if proc.returncode is not None:
        return
    try:
        proc.terminate()
    except ProcessLookupError:
        return
    except Exception:
        pass

    def nachsetzen():
        if proc.returncode is None:
            try:
                proc.kill()
            except Exception:
                pass

    try:
        asyncio.get_running_loop().call_later(KILL_FRIST, nachsetzen)
    except RuntimeError:        # kein laufender Loop (Server fährt herunter): nicht warten
        nachsetzen()


async def anhalten(run) -> bool:
    """Stop-Knopf, sanft: claude bricht den Zug selbst ab. Vorher wurde der
    Prozess sofort getötet — dann fehlte im Verlauf das Ende des Zugs, und was
    claude im Hintergrund gestartet hatte, lief verwaist weiter.
    False = geht so nicht (kein Prozess, Nachlauf ohne laufenden Zug), dann
    beendet der Aufrufer hart."""
    if run.agent_slug or run.auftrag_id:
        # Züge der Firma: der Dispatcher erkennt „von Hand gestoppt“ daran, dass
        # der Lauf abgebrochen wird (engine._zustellen_innen, CancelledError).
        return False
    if run.done or run.stdin_closed or not run.proc or run.nachlauf or run.proc.returncode is not None:
        return False
    try:
        run.proc.stdin.write(stdin_unterbrechen())
        await run.proc.stdin.drain()
    except Exception as e:
        print(f"[run] Unterbrechen von {run.id} fehlgeschlagen: {type(e).__name__}: {e}", flush=True)
        return False
    run.unterbrechung = "stop"
    run.stopped = True
    asyncio.get_running_loop().call_later(STOP_FRIST, _stop_absichern, run)
    return True


def _stop_absichern(run):
    """Wecker nach dem Stop-Knopf: ist claude noch da (hängt, oder eine
    Hintergrundaufgabe hält ihn), wird er wie früher beendet. Kam nach dem Stopp
    eine neue Nachricht in den Prozess, gilt der Stopp nicht mehr."""
    if not run.done and run.stopped and run.task:
        run.task.cancel()


# Sitzungen, die den Hinweis „Chrome fehlt“ schon bekommen haben: einmal
# reicht, nicht bei jeder Nachricht wieder.
OHNE_CHROME_GEMELDET: set = set()


def _ohne_chrome(session_id, init: dict) -> bool:
    """Fehlt Claude in Chrome in diesem Lauf, und ist das für die Sitzung neu?
    claude meldet keinen Fehler, der Server steht einfach nicht in der Liste."""
    if any((m or {}).get("name") == "claude-in-chrome" for m in init.get("mcp_servers") or []):
        return False
    if session_id in OHNE_CHROME_GEMELDET:
        return False
    OHNE_CHROME_GEMELDET.add(session_id)
    return True


MODEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9./,:_-]{0,63}$")
EFFORTS = {"low", "medium", "high", "xhigh", "max"}


def start_run(prompt, work_dir, mode, model="", session_id=None, resume_at=None,
              effort="", chat=False):
    """Gemeinsamer Unterbau für Chat-Läufe und geplante Aufgaben.

    chat: ein Lauf aus dem Chat — nur er kennt das Ticket-Board und die Firma,
    geplante Aufgaben nicht."""
    gc_runs()
    run_id = uuid.uuid4().hex
    conf = cfg.load_settings()
    run = Run(run_id, work_dir, session_id, model, initial_prompt=prompt)

    cmd = [
        claude_bin() or "claude", "-p",
        "--output-format", "stream-json",
        "--input-format", "stream-json",   # Nachricht via stdin -> Inject möglich
        "--verbose",
        "--include-partial-messages",
        # Meldet jede angenommene Nachricht samt uuid zurück: so springt eine
        # Karte des Ticket-Boards an die Stelle im Chat.
        "--replay-user-messages",
        "--permission-mode", mode,
        "--chrome",   # Claude in Chrome: im -p-Modus nicht automatisch aktiv
    ]
    if model:
        cmd += ["--model", model]
    cmd += ["--fallback-model", cfg.fallback_models(model)]
    if effort in EFFORTS:
        cmd += ["--effort", effort]
    # Im Chat nur Festes im Systemprompt: Termine und Zahlen hängt die Route
    # hinten an die Nachricht (core.lage_anhang), sonst bräche jeder neue
    # Termin den Zwischenspeicher für den ganzen Verlauf. Was die Firma getan
    # hat, steht ebenso hinten an der Nachricht.
    persona = load_persona(lage=not chat)
    if chat:
        persona = (persona + "\n\n" + genui.regeln()).strip()
    if chat and conf["tiles"]["tickets"]:
        persona = (persona + "\n\n" + tickmod.regeln()).strip()
    if chat and conf["team"]["aktiv"]:
        from server.team import chat as teamchat
        persona = (persona + "\n\n" + teamchat.regeln()).strip()
    if persona:
        run.persona_datei = persona_datei(persona)
        cmd += ["--append-system-prompt-file", str(run.persona_datei)]
    if session_id:
        cmd += ["--resume", session_id] + frischer_systemprompt()
        if resume_at:
            # Bearbeitete Nachricht: bis zu dieser Stelle fortsetzen, als
            # eigene neue Sitzung — das Original bleibt unangetastet.
            cmd += ["--resume-session-at", resume_at, "--fork-session"]

    RUNS[run_id] = run
    run.task = asyncio.create_task(run_claude(run, cmd))
    return run


# ---------- Prozessregister für die Wiederaufnahme nach einem Neustart ----------
PROJECTS_DIR = core.PROJECTS_DIR
LAEUFE = BASE_DIR / "laeufe.json"
NACHLESEN_TAKT = 1.0


def _laeufe_lesen() -> dict:
    try:
        d = json.loads(LAEUFE.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except Exception:
        return {}


def _laeufe_schreiben(d: dict):
    try:
        if not d:
            LAEUFE.unlink(missing_ok=True)
            return
        tmp = LAEUFE.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(LAEUFE)
    except OSError as e:
        print(f"[run] laeufe.json: {e}", flush=True)


def merken(run, programm=None):
    """Laufenden claude-Prozess vermerken: beim Start und sobald die Sitzung feststeht."""
    if not run.proc:
        return
    d = _laeufe_lesen()
    e = d.get(run.id) or {"pid": run.proc.pid, "kennung": _kennung(run.proc.pid),
                          "programm": programm or "", "cwd": run.cwd,
                          "start": run.started, "model": run.model}
    if run.auftrag_id:
        e["auftrag"] = run.auftrag_id
    e["session_id"] = run.session_id
    d[run.id] = e
    _laeufe_schreiben(d)


def vergessen(run_id):
    d = _laeufe_lesen()
    if d.pop(run_id, None) is not None:
        _laeufe_schreiben(d)


def _lebt(pid, kennung) -> bool:
    """Läuft der Prozess noch — und ist es noch derselbe, den wir gestartet haben?"""
    return bool(kennung) and _kennung(pid) == kennung
