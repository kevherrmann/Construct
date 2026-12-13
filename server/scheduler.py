"""Geplante Aufgaben: Kalender-Termine mit Cody-Prompt zur richtigen Zeit ausführen."""
import asyncio
import datetime
import time

import cal
from server import config as cfg, local_state
from server import telegram_bot as tgmod

from server.core import BASE_DIR, DEFAULT_CWD
from server.runs import start_run


# ---------- Geplante Aufgaben (Kalender-Termine mit Cody-Prompt) ----------
# Läuft nur, wenn Telegram eingerichtet ist — und nur, solange CONSTRUCT läuft.
# Zur Termin-Zeit startet ein normaler Run; das Ergebnis kommt per Telegram.
TASK_STATE = BASE_DIR / "tasks_state.json"


def _import_tasks(db, legacy):
    if not all(type(ts) is int for ts in legacy.values()):
        raise ValueError("Ungültige Zeitstempel in tasks_state.json")
    db.execute("CREATE TABLE task_runs (task_key TEXT PRIMARY KEY, started INTEGER NOT NULL)")
    db.executemany("INSERT INTO task_runs VALUES (?, ?)", legacy.items())


def claim_task(key: str) -> bool:
    """Pro Termin und Datum darf nur ein Scheduler starten, auch nach einem Neustart."""
    with local_state.table(TASK_STATE, "task_runs", _import_tasks) as db:
        now = int(time.time())
        result = db.execute("INSERT INTO task_runs VALUES (?, ?) ON CONFLICT(task_key) DO NOTHING",
                            (key, now))
        if result.rowcount != 1:
            return False
        db.execute("DELETE FROM task_runs WHERE started < ?", (now - 60 * 86400,))
        return True


def _due_tasks():
    now = datetime.datetime.now()
    hm = now.strftime("%H:%M")
    due = [(event, f"{event['id']}:{event['date']}") for event in cal.events_on(now.date())
           if (event.get("prompt") or "").strip() and (event.get("time") or "09:00") <= hm]
    if not due:
        return []
    # Bereits erledigte Aufträge nicht jede Minute erneut zum Schreiben anmelden.
    # Über den Start entscheidet trotzdem erst der atomare INSERT in claim_task.
    with local_state.table(TASK_STATE, "task_runs", _import_tasks) as db:
        done = set()
        for start in range(0, len(due), 500):  # Auch SQLite mit kleinem Parameterlimit.
            keys = [key for _, key in due[start:start + 500]]
            placeholders = ",".join("?" for _ in keys)
            query = f"SELECT task_key FROM task_runs WHERE task_key IN ({placeholders})"
            done.update(row[0] for row in db.execute(query, keys))
    return [(event, key) for event, key in due if key not in done]


async def scheduler_loop():
    # Läuft immer mit, arbeitet aber nur, solange Telegram eingerichtet ist:
    # das Ergebnis einer geplanten Aufgabe kommt per Telegram an.
    while True:
        try:
            if not tgmod.enabled():
                await asyncio.sleep(60)
                continue
            for ev, key in await asyncio.to_thread(_due_tasks):
                if not await asyncio.to_thread(claim_task, key):
                    continue
                title = ev.get("title") or "(ohne Titel)"
                print(f"[sched] starte Aufgabe: {title}", flush=True)
                who = cfg.user_name()
                prompt = cfg.L(
                    f"[Geplante Aufgabe aus dem Kalender — Termin: „{title}“, "
                    f"{ev.get('date')} {ev.get('time') or ''}. {who} sieht deine Antwort "
                    f"als Telegram-Nachricht. Fasse dich entsprechend.]",
                    f"[Scheduled task from the calendar — event: “{title}”, "
                    f"{ev.get('date')} {ev.get('time') or ''}. {who} will read your reply "
                    f"as a Telegram message. Keep it short accordingly.]",
                ) + f"\n\n{ev['prompt']}"
                tconf = tgmod.load_conf()
                run = start_run(prompt, DEFAULT_CWD, tconf["mode"], tconf["model"],
                                effort=cfg.DEFAULT_EFFORT)
                run.notify_always = True
                run.task_title = title
        except Exception as e:
            print(f"[sched] fehler: {type(e).__name__}: {e}", flush=True)
        await asyncio.sleep(60)
