"""Lokale SQLite-Daten für Sitzungen und geplante Aufgaben, nicht für Chatverläufe."""
import json
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import closing, contextmanager
from pathlib import Path

from server.geheim import kaputte_aufheben, nur_fuer_mich


def database_path(source: Path) -> Path:
    return source.with_name('construct.sqlite3')


def _legacy(source: Path) -> dict:
    try:
        data = json.loads(source.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return {}
    if not isinstance(data, dict):
        raise ValueError(f'Ungültiges Format: {source.name}')
    return data


@contextmanager
def table(
    source: Path, name: str, initialize: Callable[[sqlite3.Connection, dict], None],
) -> Iterator[sqlite3.Connection]:
    """Die Tabelle ist zugleich die Importmarke. DDL und Import gelingen nur gemeinsam.

    Sitzungen und Aufträge werden unabhängig voneinander beim ersten Zugriff importiert.
    Im Normalbetrieb brauchen Lesezugriffe keine Schreibsperre.
    """
    path = database_path(source)
    with closing(sqlite3.connect(path, timeout=10)) as db, db:
        def exists():
            return db.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone()

        if not exists():
            db.execute('BEGIN IMMEDIATE')
            if not exists():  # Ein anderer Prozess könnte inzwischen fertig sein.
                nur_fuer_mich(path)
                try:
                    initialize(db, _legacy(source))
                except ValueError:
                    kaputte_aufheben(source)
                    raise
        yield db
