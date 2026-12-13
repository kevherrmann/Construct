import shutil
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import cal
from server.routes.calendar import router


@pytest.fixture
def store(tmp_path, monkeypatch):
    path = tmp_path / "events.json"
    monkeypatch.setattr(cal, "EVENTS_FILE", path)
    return path


@pytest.fixture
def api(store):
    app = FastAPI()
    app.include_router(router)
    return TestClient(app)


@pytest.mark.parametrize("date,time", [("2030-02-29", ""), ("20300101", ""),
                                      ("2030-01-01", "25:00"), ("2030-01-01", "12:60"),
                                      ("2030-01-01", "9:5")])
def test_invalid_event(store, api, date, time):
    body = {"date": date, "time": time, "title": "Test"}
    assert api.post("/api/events", json=body).status_code == 400
    assert cal._cli(["add", date, *([time] if time else []), "Test"]) != 0
    with pytest.raises(ValueError):
        cal.add_event(**body)
    assert not store.exists()


def test_upcoming_one_snapshot(store, monkeypatch):
    from datetime import date
    from unittest.mock import Mock
    cal.add_event("2026-12-25", "Start", "18:00")
    cal.add_event("2026-12-25", "Früh")
    cal.add_event("2000-01-01", "Neujahr", repeat="yearly")
    cal.add_event("2027-01-02", "Außerhalb")
    load = Mock(wraps=cal.load_events)
    monkeypatch.setattr(cal, "load_events", load)
    result = cal.upcoming(today=date(2026, 12, 25))
    assert [e["title"] for e in result] == ["Früh", "Start", "Neujahr"]
    assert result[-1]["date"] == "2027-01-01"
    load.assert_called_once_with()


def test_valid_times(store, api):
    assert cal._cli(["add", "2032-02-29", "9:05", "Test"]) == 0
    assert cal._cli(["add", "--yearly", "01-01", "Tag", "Notiz"]) == 0
    assert [e["time"] for e in api.get("/api/events").json() if e["title"] == "Test"] == ["09:05"]


@pytest.mark.parametrize("raw", [b"{", b"{}", b"[null]", b"[{}]", b"\xff", b"unreadable"])
def test_bad_file_preserved(store, api, raw, monkeypatch):
    store.write_bytes(raw)
    if raw == b"unreadable":
        read = Path.read_text

        def denied(path, *args, **kwargs):
            if path == store:
                raise PermissionError
            return read(path, *args, **kwargs)

        monkeypatch.setattr(Path, "read_text", denied)
    assert cal._cli(["add", "2030-01-01", "Test"]) != 0
    assert api.post("/api/events", json={"date": "2030-01-01", "title": "Test"}).status_code == 500
    assert api.delete("/api/events/id").status_code == 500
    assert api.get("/api/events").status_code == 500
    assert store.read_bytes() == raw


@pytest.mark.parametrize("delete", [False, True])
def test_cli_during_web_update(store, api, monkeypatch, delete):
    script = shutil.copy(cal.__file__, store.parent / "cal.py")
    old = cal.add_event("2030-01-01", "Alt")
    load = cal.load_events
    children = []

    def read_then_start_cli():
        events = load()
        # Genau zwischen Lesen und Schreiben: ohne Sperre geht CLI verloren.
        child = subprocess.Popen([sys.executable, script, "add", "2030-01-02", "CLI"])
        children.append(child)
        try:
            child.wait(timeout=0.5)
        except subprocess.TimeoutExpired:
            pass  # CLI wartet auf die Web-Sperre
        return events

    monkeypatch.setattr(cal, "load_events", read_then_start_cli)
    if delete:
        response = api.delete("/api/events/" + old["id"])
    else:
        response = api.post("/api/events", json={"date": "2030-01-03", "title": "Web"})
    assert response.status_code == 200
    assert [child.wait(timeout=10) for child in children] == [0]
    assert [e["title"] for e in load()] == (["CLI"] if delete else ["Alt", "CLI", "Web"])
