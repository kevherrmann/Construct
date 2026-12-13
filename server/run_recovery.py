"""Läufe nach einem Server-Neustart aus den Sitzungsdateien wieder aufnehmen."""
import asyncio
import json
import os
import signal
import time
from datetime import datetime

from server import config as cfg
from server.core import extract_text
from server.run_events import _ergebnis_ereignis, _werkzeug_ereignis


# ---------- Läufe über einen Server-Neustart retten ----------
# Ein Lauf lebt nur im Speicher dieses Prozesses (RUNS). Endet der Server, ohne
# herunterzufahren (kill, ein neuer Start mit neuerem Code beendet den alten,
# Absturz), läuft der claude-Prozess trotzdem weiter und schreibt seine Antwort
# fertig in die Sitzungsdatei — nur kannte der neue Server die Lauf-ID nicht.
# Die Oberfläche bekam 404 („Lauf nicht mehr verfügbar"), die Antwort sah
# niemand, im Raum fehlte die Sprechblase (06.10.2026 zweimal hintereinander).
#
# Darum steht jeder laufende claude-Prozess in laeufe.json. Der neue Server
# nimmt ihn beim Start unter DERSELBEN Lauf-ID wieder auf und liest die Antwort
# aus der Sitzungsdatei mit; die Oberfläche dockt einfach wieder an. Text kommt
# dabei blockweise statt Wort für Wort. ⏻ fährt dagegen sauber herunter und
# beendet die Läufe selbst — dort bleibt nichts übrig, was zu retten wäre.


def _zeit(ts) -> float:
    try:
        return datetime.fromisoformat(str(ts).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return 0.0


class _Leser:
    """Neue Zeilen der Sitzungsdatei -> dieselben Ereignisse, die run_claude aus
    dem Live-Strom macht. Gelesen wird nur, was nach dem Start des Laufs kam."""

    def __init__(self, run):
        self.run = run
        self.ab = run.started - 2       # die Zeitstempel schreibt claude selbst
        self.pos = 0
        self.rest = b""
        self.prompt_gesehen = False
        self.thinking = False
        self.fertig = False             # letzte Antwort regulär abgeschlossen

    def lesen(self, datei):
        try:
            with datei.open("rb") as fh:
                fh.seek(self.pos)
                data = fh.read()
        except OSError:
            return
        self.pos += len(data)
        data = self.rest + data
        cut = data.rfind(b"\n") + 1          # halbe letzte Zeile wird gerade geschrieben
        data, self.rest = data[:cut], data[cut:]
        for line in data.split(b"\n"):
            if not line.strip():
                continue
            try:
                ev = json.loads(line.decode("utf-8", "replace"))
            except Exception:
                continue
            if isinstance(ev, dict):
                self.eintrag(ev)

    def eintrag(self, ev):
        if ev.get("isSidechain") or _zeit(ev.get("timestamp")) < self.ab:
            return
        msg = ev.get("message") if isinstance(ev.get("message"), dict) else {}
        content = msg.get("content")
        if ev.get("type") == "user":
            if isinstance(content, list) and any(isinstance(b, dict) and b.get("type") == "tool_result"
                                                 for b in content):
                for b in content:
                    if isinstance(b, dict) and b.get("type") == "tool_result":
                        self.run.emit(_ergebnis_ereignis(b))
                return
            txt = extract_text(content).strip()
            if ev.get("isMeta") or not txt or txt.startswith("<"):
                return
            if not self.prompt_gesehen:      # die Nachricht, mit der der Lauf begann
                self.prompt_gesehen = True
                # Auf sie bezieht sich eine Markerzeile am Ende der Antwort
                self.run.letzte_uuid = str(ev.get("uuid") or "")
                return
            self.fertig = False
            self.run.emit({"type": "user_inject", "text": txt, "urls": []})
        elif ev.get("type") == "assistant" and isinstance(content, list):
            for b in content:
                if not isinstance(b, dict):
                    continue
                if b.get("type") == "text" and b.get("text"):
                    # Zwei Textblöcke ohne Werkzeug dazwischen klebten sonst ohne
                    # Leerzeile aneinander (live trennt sie der Stream selbst).
                    davor = self.run.events and self.run.events[-1].get("type") == "text"
                    self.run.emit({"type": "text", "text": ("\n\n" if davor else "") + b["text"]})
                elif b.get("type") == "thinking" and not self.thinking:
                    self.thinking = True
                    self.run.emit({"type": "thinking_marker"})
                elif b.get("type") == "tool_use":
                    self.run.emit(_werkzeug_ereignis(b))
            self.fertig = msg.get("stop_reason") in ("end_turn", "stop_sequence")


async def _nachlesen(run, pid, kennung):
    """Hintergrund-Task für einen aufgenommenen Lauf: Sitzungsdatei mitlesen,
    bis der claude-Prozess weg ist."""
    # Erst zur Laufzeit auf den aktuellen Zustand des Laufmanagers zugreifen.
    from server import runs

    # Im Thread: unter macOS startet _kennung jedes Mal `ps` (bis 5 s), und das
    # hielte im Sekundentakt die ganze Ereignisschleife an.
    def lebt_noch():
        return asyncio.to_thread(runs._lebt, pid, kennung)
    lief = await lebt_noch()
    leser = runs._Leser(run)
    datei = None
    try:
        while True:
            lebt = await lebt_noch()
            if datei is None:
                datei = next(iter(runs.PROJECTS_DIR.glob(f"*/{run.session_id}.jsonl")), None)
            if datei is not None:
                leser.lesen(datei)           # nach dem Lebenszeichen: steht dann alles drin
            if not lebt:
                break
            await asyncio.sleep(runs.NACHLESEN_TAKT)
        if leser.fertig:
            if not run.agent_slug:
                runs._firma_marke(run)
            run.emit({"type": "done", "session_id": run.session_id})
        else:
            run.emit({"type": "error", "message": cfg.L(
                "⚠ CONSTRUCT wurde neu gestartet, bevor die Antwort fertig war. Schick einfach nochmal.",
                "⚠ CONSTRUCT restarted before the answer was finished. Just send it again.")})
    except asyncio.CancelledError:
        # Stop-Knopf: wie bei einem eigenen Lauf den Prozess beenden
        run.stopped = True
        if await lebt_noch():
            try:
                os.kill(pid, signal.SIGTERM)
            except OSError:
                pass
        run.emit({"type": "error", "message": "⏹ Gestoppt."})
        raise
    except Exception as e:
        print(f"[run] nachlesen: {type(e).__name__}: {e}", flush=True)
        run.emit({"type": "error", "message": f"Server-Fehler: {e}"})
    finally:
        runs.vergessen(run.id)
        run.finish()
        if lief and not run.stopped:
            runs.maybe_notify(run)


def aufnehmen():
    """Beim Serverstart: Läufe des vorigen Servers unter ihrer Lauf-ID wieder
    aufnehmen. Auch schon beendete — deren Antwort steht dann fertig da."""
    from server import runs

    for rid, e in runs._laeufe_lesen().items():
        if rid in runs.RUNS or not isinstance(e, dict):
            continue
        if e.get("auftrag"):
            # Ein Zug der Firma: sein Bus-Token starb mit dem alten Server, liefern
            # kann er nicht mehr — und der Dispatcher stellt dieselbe Nachricht
            # gleich neu zu (engine.wieder_aufnehmen), mit --resume auf DIESELBE
            # Sitzung. Liefe der alte weiter, schrieben zwei Prozesse in eine.
            if runs._lebt(e.get("pid"), e.get("kennung") or ""):
                try:
                    os.kill(e["pid"], signal.SIGTERM)
                except OSError:
                    pass
            runs.vergessen(rid)
            continue
        sid = e.get("session_id")
        if not sid:
            # Vor dem ersten Lebenszeichen abgerissen: keine Sitzung, nichts nachzulesen
            runs.vergessen(rid)
            continue
        run = runs.Run(rid, e.get("cwd") or "", sid, e.get("model") or "")
        run.started = float(e.get("start") or time.time())
        run.stdin_closed = True       # stdin hing am alten Server; Nachgeschobenes wartet
        runs.RUNS[rid] = run
        run.emit({"type": "session", "session_id": sid})
        run.task = asyncio.create_task(runs._nachlesen(run, e.get("pid"), e.get("kennung") or ""))
        print(f"[run] Lauf {rid[:8]} nach Neustart wieder aufgenommen (Sitzung {sid[:8]})", flush=True)
