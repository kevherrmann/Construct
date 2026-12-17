#!/usr/bin/env python3
"""
cal.py — Codys Kalender. Kleine, robuste Termin-Verwaltung.

Eine einzige Wahrheit: events.json (neben dieser Datei) — genau die Datei, die
auch die Matrix-Weboberfläche anzeigt. Dieses Modul wird von app.py & dem
Telegram-Bot importiert UND von Cody als CLI benutzt.

CLI (so trägt Cody Termine ein):
  python3 cal.py add 2026-06-28 15:00 "Zahnarzt" ["Notiz"]
  python3 cal.py add 2026-06-28 "Geburtstag Oma"     # ohne Uhrzeit = ganztägig
  python3 cal.py add --yearly 06-28 "Geburtstag Oma"  # jährlich wiederkehrend
  python3 cal.py list [2026-06]                       # alle oder ein Monat
  python3 cal.py upcoming [tage]                      # default 7 Tage
  python3 cal.py today
  python3 cal.py rm <id>

Termin-Format (events.json = Liste solcher Objekte):
  {"id":"a1b2c3d4","date":"2026-06-28","time":"15:00","title":"Zahnarzt",
   "notes":"","created":"2026-06-27T18:40:00"}
  time == "" bedeutet ganztägig.
"""
import datetime
import json
import os
import re
import sys
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path

EVENTS_FILE = Path(__file__).parent / "events.json"
_TIME_RE = re.compile(r"^([01]?\d|2[0-3]):[0-5]\d$", re.ASCII)
_DE_DOW = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"]
_EN_DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


# ---------- Lesen / Schreiben (atomar) ----------
_LOCK = threading.Lock()


@contextmanager
def _write_lock():
    # Separate, dauerhafte Datei: replace() tauscht die Kalenderdatei aus.
    with _LOCK, EVENTS_FILE.with_suffix(".json.lock").open("a+b") as lock:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                msvcrt.locking(lock.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(lock, fcntl.LOCK_EX)
            yield  # Schließen gibt flock wieder frei


def load_events():
    try:
        data = json.loads(EVENTS_FILE.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError) as exc:
        raise OSError("Kalenderdatei nicht lesbar oder beschädigt") from exc
    if not isinstance(data, list) or not all(
        isinstance(e, dict) and all(isinstance(e.get(k), str) and e[k] for k in ("id", "date", "title"))
        and isinstance(e.get("time", ""), str) for e in data
    ):
        raise OSError("Ungültiges Format der Kalenderdatei")
    return data


def _save_events(events):
    """Sortiert (Datum, Uhrzeit) und schreibt atomar, damit die Datei nie halb-kaputt ist."""
    events = sorted(events, key=lambda e: (e.get("date", ""), e.get("time", "")))
    tmp = EVENTS_FILE.with_name(EVENTS_FILE.name + ".tmp")
    tmp.write_text(json.dumps(events, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(EVENTS_FILE)
    return events


def add_event(date, title, time="", notes="", repeat="", prompt=""):
    if any(v is not None and not isinstance(v, str) for v in (date, title, time, notes, repeat, prompt)):
        raise ValueError("Terminangaben müssen Text sein")
    date, title, time = (date or "").strip(), (title or "").strip(), (time or "").strip()
    if not date or not title:
        raise ValueError("date und title sind nötig")
    try:
        if datetime.date.fromisoformat(date).isoformat() != date:
            raise ValueError
    except ValueError:
        raise ValueError("Ungültiges Datum (erwartet YYYY-MM-DD)") from None
    if time and not _TIME_RE.fullmatch(time):
        raise ValueError("Ungültige Uhrzeit (erwartet HH:MM)")
    ev = {
        "id": uuid.uuid4().hex[:8],
        "date": date,
        "time": time.zfill(5) if time else "",
        "title": title,
        "notes": (notes or "").strip(),
        "repeat": (repeat or "").strip(),   # "" = einmalig, "yearly" = jährlich (z.B. Geburtstag)
        "prompt": (prompt or "").strip(),   # geplante Cody-Aufgabe: läuft zur Termin-Zeit (Ergebnis per Telegram)
        "created": datetime.datetime.now().isoformat(timespec="seconds"),
    }
    with _write_lock():
        events = load_events()
        events.append(ev)
        _save_events(events)
    return ev


def remove_event(eid):
    with _write_lock():
        events = load_events()
        keep = [e for e in events if e.get("id") != eid]
        if len(keep) != len(events):
            _save_events(keep)
    return len(events) - len(keep)


# ---------- Abfragen ----------
def events_on(day):
    """Wiederholungen mit dem Datum des konkreten Tages zurückgeben."""
    return upcoming(0, day)


def upcoming(days=7, today=None):
    """Ein konsistenter Kalenderstand für den gesamten Zeitraum, beide Grenzen inklusive."""
    today = today or datetime.date.today()
    end = today + datetime.timedelta(days=days)
    start_str, end_str = today.isoformat(), end.isoformat()
    out = []
    for event in load_events():
        date = event["date"]
        if event.get("repeat") != "yearly":
            if start_str <= date <= end_str:
                out.append(event)
            continue
        for year in range(today.year, end.year + 1):
            try:
                occurrence = datetime.date.fromisoformat(f"{year:04d}-{date[5:]}")
            except ValueError:  # z.B. 29. Februar im Nichtschaltjahr
                continue
            if today <= occurrence <= end:
                out.append(dict(event, date=occurrence.isoformat()))
    return sorted(out, key=lambda e: (e["date"], e.get("time", "")))


def context_block(days=7, today=None, *, cli=False):
    """Kalender-Block samt Anleitung fürs Eintragen — für Telegram und geplante
    Aufgaben, die alles in einem Stück bekommen.

    Dadurch *weiß* Cody jederzeit, was ansteht, und kann von sich aus erinnern.
    Die Anleitung nennt den ECHTEN Pfad dieser Datei: fest in der Persona
    stünde er nur für einen Rechner richtig.
    """
    try:
        from server import config
        en = config.lang() == "en"
    except Exception:
        en = False
    block = lage_block(days, today)
    if cli and not block:
        block = (f"Project calendar: No events in the next {days} days." if en
                 else f"Projektkalender: Keine Termine in den nächsten {days} Tagen.")
    return (block + _cli_help(en)).strip()


def cli_hilfe():
    """Nur die Anleitung, ohne Termine: ändert sich nie und darf darum in den
    Systemprompt, ohne dessen Zwischenspeicher zu brechen."""
    try:
        from server import config
        en = config.lang() == "en"
    except Exception:
        en = False
    return _cli_help(en).strip()


def lage_block(days=7, today=None):
    """Datum und anstehende Termine, ohne Anleitung — ändert sich laufend."""
    today = today or datetime.date.today()
    try:
        from server import config
        en = config.lang() == "en"
    except Exception:
        en = False
    dow = _EN_DOW if en else _DE_DOW
    ups = upcoming(days, today)
    if not ups:
        return ""
    if en:
        head = f"## Project calendar (today is {dow[today.weekday()]}, {today.isoformat()})"
    else:
        head = f"## Projektkalender (heute ist {dow[today.weekday()]}, {today.isoformat()})"
    lines = [head, "Upcoming events: remind the user when relevant." if en
             else "Anstehende Termine: Erinnere den Nutzer daran, wenn es passt."]
    for e in ups:
        d = datetime.date.fromisoformat(e["date"])
        delta = (d - today).days
        if delta == 0:
            when = "TODAY" if en else "HEUTE"
        elif delta == 1:
            when = "tomorrow" if en else "morgen"
        else:
            when = f"{dow[d.weekday()]} {d.isoformat() if en else d.strftime('%d.%m.')}"
        t = (" " + e["time"]) if e.get("time") else ""
        note = f" — {e['notes']}" if e.get("notes") else ""
        lines.append(f"- {when}{t}: {e['title']}{note}")
    return "\n".join(lines)


def _cli_help(en: bool) -> str:
    """Eine Zeile mit dem Pfad dieser Installation. Details liefert das CLI
    selbst (ohne Argumente) — die stehen nicht in JEDEM Prompt."""
    py = "python" if os.name == "nt" else "python3"
    c = f'{py} "{Path(__file__).resolve()}"'
    if en:
        return f"\n\nManage project events: `{c}` (add / upcoming / today / list / rm — run without arguments for help)."
    return f"\n\nProjekttermine verwalten: `{c}` (add / upcoming / today / list / rm — ohne Argumente = Hilfe)."


# ---------- CLI ----------
def _fmt(e):
    t = e.get("time") or "ganztägig"
    note = f"  ({e['notes']})" if e.get("notes") else ""
    rep = "  🔁 jährlich" if e.get("repeat") == "yearly" else ""
    return f"{e.get('date')}  {t:<9}  {e.get('title', '')}{note}{rep}  [{e.get('id')}]"


def _cli(argv):
    try:
        return _run_cli(argv)
    except (ValueError, OSError) as exc:
        print(exc, file=sys.stderr)
        return 1


def _run_cli(argv):
    if not argv:
        print(__doc__.strip())
        return 0
    cmd = argv[0].lower()

    if cmd == "add":
        rest = argv[1:]
        # --yearly / -y irgendwo in den Argumenten -> jährlich wiederkehrend
        repeat = "yearly" if any(a in ("--yearly", "-y") for a in rest) else ""
        rest = [a for a in rest if a not in ("--yearly", "-y")]
        if len(rest) < 2:
            print('Nutzung: cal.py add [--yearly] YYYY-MM-DD [HH:MM] "Titel" ["Notiz"]')
            print('         (bei --yearly ist auch MM-DD ohne Jahr erlaubt)')
            return 1
        date = rest[0]
        if repeat == "yearly" and re.match(r"^\d{2}-\d{2}$", date):
            date = f"{datetime.date.today().year}-{date}"   # Jahr ist bei jährlich nur Anker
        rest = rest[1:]
        time = ""
        # Auch ungültige Uhrzeiten prüfen, nicht als Titel speichern.
        if re.fullmatch(r"[+-]?\d*:[\d:]*", rest[0].strip()):
            time, rest = rest[0], rest[1:]
        if not rest:
            print("Kein Titel angegeben.")
            return 1
        title = rest[0]
        notes = rest[1] if len(rest) > 1 else ""
        print("✓ eingetragen:", _fmt(add_event(date, title, time, notes, repeat)))
        return 0

    if cmd == "rm":
        if len(argv) < 2:
            print("Welche ID? (siehe cal.py list)")
            return 1
        n = remove_event(argv[1])
        print(f"✓ {n} Termin(e) gelöscht." if n else "Keine passende ID gefunden.")
        return 0

    if cmd == "list":
        evs = load_events()
        if len(argv) > 1:
            evs = [e for e in evs if e.get("date", "").startswith(argv[1])]
        if not evs:
            print("(keine Termine)")
            return 0
        for e in sorted(evs, key=lambda e: (e.get("date", ""), e.get("time", ""))):
            print(_fmt(e))
        return 0

    if cmd == "today":
        today = datetime.date.today()
        evs = events_on(today)
        if not evs:
            print(f"Heute ({today.isoformat()}) steht nichts an.")
            return 0
        print(f"Heute ({today.isoformat()}):")
        for e in evs:
            print("  " + _fmt(e))
        return 0

    if cmd == "upcoming":
        days = int(argv[1]) if len(argv) > 1 and argv[1].isdigit() else 7
        print(context_block(days, cli=True))
        return 0

    print(f"Unbekannter Befehl: {cmd}")
    print(__doc__.strip())
    return 1


if __name__ == "__main__":
    if sys.platform == "win32":   # in Pipe/Datei sonst cp1252: "✓", "→" und Emojis brächen ab
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(_cli(sys.argv[1:]))
