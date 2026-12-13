"""Claude-Code-Sessions auf der Platte: Metadaten (Namen, Archiv),
Transkripte lesen, Filter für fremde und versteckte Sessions.
"""
import json
import os
import re
import threading

from server.core import BASE_DIR, PROJECTS_DIR, extract_text
from server import local_state
# Was an Kevins Nachricht hängt ([Firma: …]) und am Ende einer Antwort steht
# ([[firma: …]]): für den Assistenten und den Server, nicht für die Anzeige.
from server.team.chat import ohne_marke, ohne_meldung


SESS_META = BASE_DIR / "sessions_meta.json"


def _import_meta(db, legacy):
    names = legacy.get("names", {})
    archived = legacy.get("archived", [])
    if (not isinstance(names, dict) or not all(isinstance(v, str) for v in names.values())
            or not isinstance(archived, list) or not all(isinstance(s, str) for s in archived)):
        raise ValueError("Ungültige Sitzungsdaten in sessions_meta.json")
    db.execute("CREATE TABLE session_meta (sid TEXT PRIMARY KEY, name TEXT, "
               "archived INTEGER NOT NULL DEFAULT 0)")
    hidden = set(archived)
    db.executemany("INSERT INTO session_meta VALUES (?, ?, ?)",
                   ((sid, names.get(sid), sid in hidden) for sid in names.keys() | hidden))


def _meta_db():
    return local_state.table(SESS_META, "session_meta", _import_meta)


def load_meta() -> dict:
    """Namen und Archivstatus aus demselben Stand lesen."""
    if not local_state.database_path(SESS_META).exists() and not SESS_META.exists():
        return {}
    with _meta_db() as db:
        rows = db.execute("SELECT sid, name, archived FROM session_meta ORDER BY sid").fetchall()
    return {"names": {sid: name for sid, name, _ in rows if name},
            "archived": [sid for sid, _, archived in rows if archived]}


def update_meta(sid: str, *, name: str | None = None, archived: bool | None = None):
    """Nur angegebene Felder ändern. Leerer Name holt den automatischen Titel zurück."""
    with _meta_db() as db:
        if name is not None:
            db.execute("INSERT INTO session_meta(sid, name) VALUES (?, ?) "
                       "ON CONFLICT(sid) DO UPDATE SET name=excluded.name", (sid, name or None))
        if archived is not None:
            db.execute("INSERT INTO session_meta(sid, archived) VALUES (?, ?) "
                       "ON CONFLICT(sid) DO UPDATE SET archived=excluded.archived", (sid, archived))
        db.execute("DELETE FROM session_meta WHERE sid=? AND name IS NULL AND archived=0", (sid,))


def delete_meta(sid: str):
    with _meta_db() as db:
        db.execute("DELETE FROM session_meta WHERE sid=?", (sid,))


# MCP-Server, deren Sitzungen von einer eigenstaendigen Agenten-Anwendung
# stammen und nicht von einem Gespraech mit Kevin.
#
# Warum es das braucht: FACTORIA arbeitet im selben Projektordner und legt pro
# Agentenzug eine eigene Claude-Code-Sitzung an. Gemessen am 04.09.2026 kamen
# 46 von 55 Eintraegen in dieser Uebersicht von dort — Kevins eigene Gespraeche
# gingen darin unter.
#
# Erkannt wird am MCP-Praefix in der WERKZEUGLISTE des Laufs, nicht am Text:
# ein Gespraech ueber Factoria (wie dieses hier) nennt den Namen auch, hat aber
# nie `mcp__factoria__*` als Werkzeug bekommen. Und die Liste steht im
# Transkript, egal ob der Agent die Werkzeuge am Ende benutzt hat — auch ein
# Zug, der nichts an den Bus gab, wird so erkannt.
# "firma" ist der Bus des Team-Modus (server/team/); "factoria" die Sitzungen aus
# der Zeit, als die Firma noch ein eigenes Programm war.
FREMDE_MCP = ("firma", "factoria")


MCP_RE = re.compile(r"^mcp__([a-z0-9_-]+)__")


# Arbeitsordner, deren Sitzungen gar nicht erst in der Uebersicht auftauchen.
# /tmp ist ein Wegwerfordner: dort landen Testlaeufe (auch von FACTORIA und vom
# Pruefstand), an denen Kevin nie weiterarbeitet. Sie werden uebersprungen und
# nicht bloss ausgeblendet — anders als die Sitzungen der Firma, die man sich
# mit dem Schalter noch ansehen koennen soll.
VERBORGENE_CWDS = ("/tmp",)


def _verborgen(cwd: str) -> bool:
    c = (cwd or "").rstrip("/")
    return any(c == v or c.startswith(v + "/") for v in VERBORGENE_CWDS)


# Der zweite Weg. Nicht jeder fremde Lauf hat einen Bus: FACTORIA startet fuer
# sich selbst auch werkzeuglose Laeufe (Gespraech verdichten, Gedaechtnis
# eindicken), und die saehen hier aus wie ein Gespraech von Kevin. Sie setzen
# deshalb eine Kennzeile an den Anfang ihres Prompts, die im Transkript landet.
# Das ist ein Textmerkmal — aber eines, das die andere Seite absichtlich setzt,
# und kein Erraten anhand des Inhalts.
INTERN_MARKEN = {"[firma-intern]": "firma", "[factoria-intern]": "factoria"}


def _fremde_firma(ev: dict) -> str:
    """Von welcher Agenten-Anwendung stammt dieser Lauf? "" = von Kevin."""
    if ev.get("type") == "attachment":
        att = ev.get("attachment") or {}
        namen = []
        if att.get("type") == "deferred_tools_delta":
            namen = att.get("addedNames") or []
        elif att.get("type") == "prompt_snapshot":
            # Seit Claude Code 2.1.29x steht die Werkzeugliste hier: bei wenigen
            # Werkzeugen gibt es kein deferred_tools_delta mehr, und die Züge der
            # Firma tauchten in der Session-Liste auf (07.10.2026).
            namen = [t.get("name") if isinstance(t, dict) else t for t in (att.get("tools") or [])]
        for n in namen:
            m = MCP_RE.match(str(n))
            if m and m.group(1) in FREMDE_MCP:
                return m.group(1)
        return ""
    if ev.get("type") == "user":
        txt = extract_text(ev.get("message", {}).get("content")).lstrip()
        for marke, firma in INTERN_MARKEN.items():
            if txt.startswith(marke):
                return firma
    return ""


def _nachricht_aus(ev: dict):
    """Ein Transkript-Ereignis -> Anzeige-Nachricht, oder None (nichts zu zeigen)."""
    t = ev.get("type")
    if t not in ("user", "assistant"):
        return None
    txt = extract_text(ev.get("message", {}).get("content")).strip()
    # Meta-Rauschen fremder Sessions (System-Reminder, CLI-Wrapper) ausblenden
    if not txt or (t == "user" and (txt.startswith("<") or txt.startswith("Caveat"))):
        return None
    if t == "user":
        txt = ohne_meldung(txt)
    else:
        txt = ohne_marke(txt)
        if not txt:
            return None
    m = {"role": t, "text": txt}
    if isinstance(ev.get("uuid"), str):
        m["uuid"] = ev["uuid"]            # Anker: dorthin springt eine Karte des Ticket-Boards
    if isinstance(ev.get("timestamp"), str):
        m["ts"] = ev["timestamp"]     # ISO-Zeit, die UI zeigt sie neben der Nachricht
    return m


def _zeile(line: bytes):
    """Eine JSONL-Zeile -> Ereignis (dict) oder None."""
    if not line.strip():
        return None
    try:
        ev = json.loads(line.decode("utf-8", "replace"))
    except Exception:
        return None
    return ev if isinstance(ev, dict) else None


def complete_offset(fh):
    """Nur bis zur letzten vollständigen JSONL-Zeile bestätigen, auch beim Andocken."""
    end = fh.seek(0, 2)
    while end:
        start = max(0, end - 8192)
        fh.seek(start)
        pos = fh.read(end - start).rfind(b"\n")
        if pos >= 0:
            return start + pos + 1
        end = start
    return 0


def _parse_transcript_lines(data: bytes):
    """JSONL-Bytes -> Anzeige-Nachrichten (wie die Verlaufs-Ansicht sie braucht)."""
    msgs = []
    for line in data.split(b"\n"):
        ev = _zeile(line)
        m = _nachricht_aus(ev) if ev else None
        if m:
            msgs.append(m)
    return msgs


SCHREIB_WERKZEUGE = ("Write", "Edit", "MultiEdit", "NotebookEdit")
BEFEHL_WERKZEUGE = ("Bash",)


def _ergebnis_text(content) -> str:
    """tool_result-Inhalt (String oder Block-Liste) -> Text."""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(b.get("text", "") for b in content if isinstance(b, dict) and b.get("type") == "text")
    return ""


class _Werkstatt:
    """Sammelt Zeile für Zeile, was eine Session geschrieben und ausgeführt hat.

    Als Zustand statt als Funktion über die ganze Datei, damit eine wachsende
    Mitschrift nur um ihren neuen Anhang weitergelesen werden muss.
    """

    def __init__(self, max_befehle: int = 80):
        self.max_befehle = max_befehle
        self.dateien: dict[str, dict] = {}
        self.befehle: list[dict] = []
        self.offen: dict[str, dict] = {}
        self.cwd = ""

    def nimm(self, ev: dict):
        if not self.cwd and isinstance(ev.get("cwd"), str):
            self.cwd = ev["cwd"]
        content = ev.get("message", {}).get("content") if isinstance(ev.get("message"), dict) else None
        if not isinstance(content, list):
            return
        ts = ev.get("timestamp") if isinstance(ev.get("timestamp"), str) else ""
        for b in content:
            if not isinstance(b, dict):
                continue
            if b.get("type") == "tool_use":
                name, inp = b.get("name", ""), b.get("input") or {}
                if name in SCHREIB_WERKZEUGE:
                    pfad = inp.get("file_path") or inp.get("notebook_path") or inp.get("path")
                    if isinstance(pfad, str) and pfad:
                        alt = self.dateien.pop(pfad, None)
                        self.dateien[pfad] = {"path": pfad, "neu": (alt or {}).get("neu", name == "Write"),
                                              "mal": (alt or {}).get("mal", 0) + 1, "ts": ts}
                elif name in BEFEHL_WERKZEUGE and isinstance(inp.get("command"), str):
                    eintrag = {"command": inp["command"], "description": inp.get("description") or "",
                               "output": None, "isError": False, "ts": ts}
                    self.befehle.append(eintrag)
                    if b.get("id"):
                        self.offen[b["id"]] = eintrag
                    # Nur die letzten zählen; ältere Einträge sonst nie wieder frei.
                    if len(self.befehle) > 2 * self.max_befehle:
                        del self.befehle[:-self.max_befehle]
            elif b.get("type") == "tool_result" and b.get("tool_use_id") in self.offen:
                eintrag = self.offen.pop(b["tool_use_id"])
                eintrag["output"] = _ergebnis_text(b.get("content"))[-4000:]
                eintrag["isError"] = bool(b.get("is_error"))

    def stand(self) -> dict:
        return {"cwd": self.cwd, "dateien": [dict(d) for d in self.dateien.values()],
                "befehle": [dict(b) for b in self.befehle[-self.max_befehle:]]}


def werkstatt_aus_transcript(data: bytes, max_befehle: int = 80) -> dict:
    """Was in einer Session an Dateien geschrieben und im Terminal ausgeführt
    wurde — für Werkbank und Fernseher im Construct-Raum. Der Verlauf, den die
    Oberfläche beim Öffnen lädt, enthält nur Text; die Werkzeuge stehen hier.

    dateien: je Pfad einmal, neueste zuletzt; befehle: die letzten max_befehle
    mit gekürzter Ausgabe; cwd: Arbeitsordner der Session.
    """
    w = _Werkstatt(max_befehle)
    for line in data.split(b"\n"):
        ev = _zeile(line)
        if ev:
            w.nimm(ev)
    return w.stand()


def model_short(mid: str) -> str:
    """Modell-ID aus einem Transkript -> der Wert, den die Auswahlliste kennt.

    Frueher wurde hier auf die Reihe verkuerzt (claude-fable-5-1 -> "fable").
    Damit ging genau die Angabe verloren, um die es geht: WELCHES Fable. Die
    Oberflaeche fuehrt inzwischen volle IDs, also wird die ID durchgereicht und
    nur um das bereinigt, was nicht zur Auswahl gehoert — der Datumsstempel
    (claude-haiku-4-5-20251001) und der Kontext-Zusatz (…[1m]).

    Unbekanntes/synthetisches -> "" (= Konto-Standard).
    """
    m = (mid or "").lower().strip()
    m = re.sub(r"\[[^\]]*\]$", "", m)          # …[1m]
    if not m.startswith("claude-"):
        return ""
    m = re.sub(r"-\d{8}$", "", m)              # …-20251001
    return m


def _last_model(data: bytes) -> str:
    """Das zuletzt in DIESER Session tatsächlich genutzte Modell (aus der letzten
    Assistant-Nachricht). So zeigt die UI beim Öffnen das Session-Modell an."""
    for line in reversed(data.split(b"\n")):
        if not line.strip() or b'"model"' not in line:
            continue
        try:
            ev = json.loads(line.decode("utf-8", "replace"))
        except Exception:
            continue
        if ev.get("type") == "assistant":
            short = model_short(ev.get("message", {}).get("model", ""))
            if short:
                return short
    return ""


def kontext_aus(ev: dict) -> int:
    """Wie lang die Session zuletzt war: Tokens, die die letzte Antwort gelesen hat
    (frisch + aus dem Cache + neu in den Cache). Nach dem Zusammenfassen sinkt die
    Zahl wieder. Nebenläufe (Subagenten) zählen nicht, sie haben ihren eigenen Kontext."""
    if ev.get("isSidechain"):
        return 0
    u = (ev.get("message") or {}).get("usage") or {}
    try:
        return int(u.get("input_tokens") or 0) + int(u.get("cache_read_input_tokens") or 0) \
            + int(u.get("cache_creation_input_tokens") or 0)
    except (TypeError, ValueError):
        return 0


# ---------- Mitschrift in Häppchen ----------
# Eine lange Session hat hunderte MB Mitschrift (gemessen 12/2026: 325 MB).
# Sie bei jedem Öffnen und im Raum alle 4 s komplett zu lesen kostete 0,7 s und
# über 600 MB Speicher je Aufruf. Die Datei wächst aber nur hinten: gemerkt wird,
# bis wohin gelesen ist, und beim nächsten Mal kommt nur der Anhang dazu.
MITSCHRIFTEN_MAX = 6          # so viele Sessions bleiben im Speicher
_PROBE = 64                   # Bytes vor der Lesemarke, an denen ein Umschreiben auffällt


class _Mitschrift:
    def __init__(self, pfad):
        self.pfad = pfad
        self.sperre = threading.Lock()
        self._leeren()

    def _leeren(self):
        self.pos = 0
        self.probe = b""
        self.kennung = None
        self.msgs: list[dict] = []
        self.model = ""
        self.ctx = 0
        self.werkstatt = _Werkstatt()

    def _unveraendert(self, fh, st) -> bool:
        """Ist das noch die Datei, die bis `pos` gelesen wurde?"""
        if self.kennung != (st.st_dev, st.st_ino) or st.st_size < self.pos:
            return False
        fh.seek(self.pos - len(self.probe))
        return fh.read(len(self.probe)) == self.probe

    def nachlesen(self):
        with self.pfad.open("rb") as fh:
            st = os.fstat(fh.fileno())
            if not self._unveraendert(fh, st):
                self._leeren()
                self.kennung = (st.st_dev, st.st_ino)
            fh.seek(self.pos)
            letzte = b""
            for line in fh:
                if not line.endswith(b"\n"):
                    break             # halbe letzte Zeile: wird gerade geschrieben
                self.pos += len(line)
                letzte = line
                ev = _zeile(line)
                if not ev:
                    continue
                m = _nachricht_aus(ev)
                if m:
                    self.msgs.append(m)
                if ev.get("type") == "assistant":
                    kurz = model_short(ev.get("message", {}).get("model", ""))
                    if kurz:
                        self.model = kurz
                    ctx = kontext_aus(ev)
                    if ctx:
                        self.ctx = ctx
                self.werkstatt.nimm(ev)
            if letzte:
                self.probe = (self.probe + letzte)[-_PROBE:]


_MITSCHRIFTEN: "dict[str, _Mitschrift]" = {}
_MITSCHRIFTEN_SPERRE = threading.Lock()


def mitschrift(pfad) -> dict:
    """Stand einer Session-Datei: Nachrichten, letztes Modell, Werkstatt und die
    Byte-Position, bis zu der gelesen wurde (Startpunkt für den Live-Tail).

    Liest nur, was seit dem letzten Aufruf dazugekommen ist. Wurde die Datei
    ersetzt oder umgeschrieben, fängt es von vorn an.
    """
    key = str(pfad)
    with _MITSCHRIFTEN_SPERRE:
        m = _MITSCHRIFTEN.pop(key, None) or _Mitschrift(pfad)
        _MITSCHRIFTEN[key] = m                      # zuletzt benutzt = hinten
        while len(_MITSCHRIFTEN) > MITSCHRIFTEN_MAX:
            _MITSCHRIFTEN.pop(next(iter(_MITSCHRIFTEN)))
    with m.sperre:
        try:
            m.nachlesen()
        except OSError:
            with _MITSCHRIFTEN_SPERRE:
                _MITSCHRIFTEN.pop(key, None)
            raise
        return {"offset": m.pos, "model": m.model, "messages": list(m.msgs),
                "werkstatt": m.werkstatt.stand(), "ctx": m.ctx}


SID_RE = re.compile(r"^[A-Za-z0-9-]{8,64}$")


def find_prompt(session_id: str, text: str, occurrence: int = 0):
    """Eine eigene Nachricht im Transkript wiederfinden — fürs Bearbeiten.

    Gesucht wird die `occurrence`-te Nutzer-Nachricht (0 = erste) mit genau
    diesem Text; angehängte Datei-Hinweise hinter dem Text zählen mit dazu.
    Liefert (uuid, parentUuid) — an parentUuid setzt der neue Lauf wieder an
    (--resume-session-at), die Nachricht selbst und alles danach fallen weg.
    parentUuid ist None, wenn es die allererste Nachricht war.
    Nicht gefunden → None.
    """
    if not SID_RE.match(session_id or ""):
        return None
    f = next(iter(PROJECTS_DIR.glob(f"*/{session_id}.jsonl")), None)
    if f is None:
        return None
    want = (text or "").strip()
    seen = 0
    with f.open("rb") as fh:          # zeilenweise: die Datei kann hunderte MB haben
        for line in fh:
            ev = _zeile(line)
            if not ev or ev.get("type") != "user" or not ev.get("uuid"):
                continue
            got = extract_text(ev.get("message", {}).get("content")).strip()
            if got == want or got.startswith(want + "\n\n["):
                if seen == occurrence:
                    return ev["uuid"], ev.get("parentUuid")
                seen += 1
    return None


def firma_sessions() -> set:
    """Sitzungen, von denen der Server selbst weiß, dass sie Züge der Firma sind:
    laufende Züge und die, die ein Auftrag gebucht hat. Sicherer als jedes Merkmal
    im Transkript, das Claude Code von Version zu Version anders schreibt — und
    schon da, bevor der erste Zug das Transkript weit genug geschrieben hat."""
    from server.runs import RUNS
    ids = {r.session_id for r in list(RUNS.values()) if r.agent_slug and r.session_id}
    try:
        from server.team import auftraege as auf
        for t in auf.alle():
            ids.update(v for v in (t.get("sessions") or {}).values() if isinstance(v, str))
    except Exception:
        pass
    return ids
