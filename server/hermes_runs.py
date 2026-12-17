"""Läufe mit fremden Modellen über Hermes, inklusive Verlaufs-Übernahme
zwischen den Maschinen.
"""
import asyncio
import sqlite3
import time
import uuid

from server import hermes as hermesmod
from server import history_transfer
from server import llm as llmmod

from server.core import PROJECTS_DIR
from server.runs import RUNS, Run, file_note, gc_runs, is_image, maybe_notify
from server.sessions import SID_RE, _nachricht_aus, _zeile


# ---------- Verlaufs-Übernahme zwischen den Maschinen ----------
def _claude_verlauf(sid: str) -> list:
    """Ganzer sichtbarer Verlauf einer Claude-Session mit Quellen (uuid, Zeit).

    Wie die Verlaufsansicht (_nachricht_aus), dazu zwei strukturierte Merkmale der
    Mitschrift: isMeta-Zeilen (eingeblendete Anleitungen, keine Worte des Nutzers)
    fallen weg, isCompactSummary markiert die Zusammenfassung einer Komprimierung.
    """
    if not SID_RE.match(sid or ""):
        return []
    f = next(iter(PROJECTS_DIR.glob(f"*/{sid}.jsonl")), None)
    if f is None:
        return []
    try:
        data = f.read_bytes()
    except OSError:
        return []
    out = []
    for line in data.split(b"\n"):
        ev = _zeile(line)
        if not ev or ev.get("isMeta") is True:
            continue
        m = _nachricht_aus(ev)
        if not m:
            continue
        out.append({"role": "user" if m["role"] == "user" else "assistant", "content": m["text"],
                    "ts": m.get("ts"), "id": m.get("uuid"), "summary": ev.get("isCompactSummary") is True})
    return out


def claude_history_msgs(sid: str, max_n=30, max_chars=40000):
    """Verlauf einer Claude-Session als Chat-Messages (role, content), gedeckelt
    wie die Übergabe: ohne Lücke, die neueste immer (notfalls ihr Ende)."""
    eintraege = history_transfer.eintraege_aus(_claude_verlauf(sid))
    gewaehlt, _ = history_transfer.auswaehlen(eintraege, max_n, max_chars)
    return [{"role": "user" if e["rolle"] == "user" else "assistant", "content": e["text"]} for e in gewaehlt]


# ---------- Läufe mit Hermes (Werkzeuge für fremde Modelle) ----------
async def run_hermes(run, sess, prompt, allow_writes: bool):
    """Hintergrund-Task für Hermes-Läufe.

    Spricht dieselbe Ereignis-Sprache wie run_claude — das Frontend merkt
    keinen Unterschied zwischen den Maschinen dahinter.
    """
    run.hermes = sess
    t0 = time.time()
    try:
        result = await sess.run(prompt, run.emit, allow_writes=allow_writes,
                                images=run.images)
        if isinstance(sess, hermesmod.AcpSession):
            await sess.finish_background(run.emit, allow_writes)
        # Ohne "done" bleibt die Oberfläche im Laufzustand und merkt sich die
        # Sitzung nicht — die naechste Nachricht begaenne dann von vorn.
        run.session_id = "hermes-" + sess.session_id
        # EIN Stats-Event in den Feldnamen, die das Frontend kennt (wie bei
        # run_claude): duration_ms, out, ctx, model.
        usage = (result or {}).get("usage") or {}
        run.emit({"type": "stats",
                  "duration_ms": int((time.time() - t0) * 1000),
                  "out": usage.get("outputTokens") or 0,
                  "ctx": (usage.get("inputTokens") or 0)
                         + (usage.get("cachedReadTokens") or 0),
                  "model": run.model})
        done = {"type": "done", "session_id": run.session_id}
        try:
            cursor = await asyncio.to_thread(hermesmod.session_tail, sess.session_id, -1,
                                             streamed=run.last_text)
            done.update(offset=cursor["offset"], background=cursor["background"], pending=cursor["pending"])
            done['reportStatus'] = cursor.get('reportStatus')
        except sqlite3.Error:
            # Der Live-Text bleibt auch dann gültig, wenn der Lesestand fehlt.
            done["sync_error"] = True
        run.emit(done)
    except asyncio.CancelledError:
        print("[hermes] gestoppt", flush=True)
        run.stopped = True
        sess.cancel()          # dem Agenten sagen, dass Schluss ist
        await asyncio.sleep(0.4)   # kurz Zeit für einen sauberen Abgang
        sess.kill()
        run.emit({"type": "error", "message": "⏹ Gestoppt."})
        raise
    except hermesmod.AcpError as e:
        run.emit({"type": "error", "message": f"⚠ Hermes: {e}"})
    except Exception as e:
        print(f"[hermes] fehler: {type(e).__name__}: {e}", flush=True)
        run.emit({"type": "error", "message": f"Server-Fehler: {type(e).__name__}: {e}"})
    finally:
        sess.kill()
        run.stdin_closed = True
        run.finish()
        if not getattr(run, "stopped", False):
            maybe_notify(run)


def carry_over_block(session_id: str) -> str:
    """Verlauf einer Sitzung als Textblock — für den Wechsel der Maschine.

    Claude Code und Hermes führen ihre Sitzungen in getrennten Ablagen; eine
    laufende Unterhaltung lässt sich nicht von der einen in die andere
    übergeben. Statt sie stillschweigend zu verlieren, wird der bisherige
    Verlauf als Kontext in die neue Sitzung gegeben. Das ist keine echte
    Fortsetzung — Werkzeug-Zustand und gelesene Dateien bleiben zurück — aber
    ehrlicher als ein Assistent, der plötzlich nichts mehr weiß. Auswahl und
    Format: server/history_transfer.py.
    """
    sid = session_id or ""
    if sid.startswith("hermes-"):
        return history_transfer.uebergabe(hermesmod.session_messages(sid[len("hermes-"):], quellen=True), "h")
    if sid.startswith("llm-"):
        return llmmod.history_block(sid)
    if sid:
        return history_transfer.uebergabe(_claude_verlauf(sid), "k")
    return ""


def start_hermes_run(text, images, pid, model, work_dir, mode, session_id=None):
    """Lauf über Hermes starten.

    session_id mit Präfix "hermes-" führt die Sitzung fort; alles andere
    (Claude- oder Chat-Sitzung) beginnt eine neue — die Verläufe liegen in
    verschiedenen Ablagen und lassen sich nicht ineinander überführen.
    """
    prompt = (text or "").strip()
    # Bilder gehen als ACP-Blöcke mit (hermes._image_blocks); andere Dateien kennt
    # ACP nicht, die bekommt das Modell wie bei claude als Hinweis + Textauszug.
    files = [p for p in (images or []) if not is_image(p)]
    if files:
        prompt = f"{prompt}\n\n{file_note(files)}".strip()
    prev = session_id if (session_id or "").startswith("hermes-") else ""
    carried = False
    if session_id and not prev:
        # Maschinenwechsel: neue Hermes-Sitzung, aber mit dem bisherigen
        # Verlauf als Kontext — sonst stünde der Assistent ohne Gedächtnis da.
        block = carry_over_block(session_id)
        if block:
            prompt = block + "\n\n" + prompt
            carried = True
    sess = hermesmod.AcpSession(work_dir, model=f"{pid}:{model}",
                                session_id=prev[len("hermes-"):] if prev else "")
    gc_runs()
    run_id = uuid.uuid4().hex
    run = Run(run_id, work_dir, prev or None, f"{pid}:{model}", initial_prompt=prompt)
    run.images = images or []
    run.stdin_closed = True   # kein Claude-stdin; /inject nutzt ggf. ACP /steer
    RUNS[run_id] = run
    if carried:
        # Sichtbar machen: der Nutzer soll wissen, dass eine neue Sitzung
        # begonnen hat und was davon mitgenommen wurde.
        run.emit({"type": "text", "text":
                  "_↪ Modellwechsel: neue Sitzung, bisheriger Verlauf als "
                  "Kontext übernommen._\n\n"})
    # Persona als Hermes-Identität (schreibt AcpSession.run, je nach Modell),
    # Kalender frisch an jede Nachricht — wie bei Claude (runs.start_run →
    # load_persona).
    run.task = asyncio.create_task(run_hermes(run, sess, hermesmod.with_context(prompt, pid in hermesmod.LOKAL),
                                              mode != "plan"))
    return run
