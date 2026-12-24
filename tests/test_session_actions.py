"""Sitzungsaktionen nur mit künstlichem Bestand und isolierten Metadaten."""
import json
import sqlite3
import subprocess
from types import SimpleNamespace

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from server import hermes, runs
from server.routes import sessions

LOCAL = "local-" + "a" * 64


@pytest.fixture
def bestand(tmp_path, monkeypatch):
    path = tmp_path / "state.db"
    monkeypatch.setenv("HERMES_HOME", str(tmp_path))
    monkeypatch.setattr(hermes, "hermes_bin", lambda: "test-hermes")
    monkeypatch.setattr(sessions, "PROJECTS_DIR", tmp_path / "projects")
    monkeypatch.setattr(sessions.llmmod, "SESS_DIR", tmp_path)
    monkeypatch.setattr(sessions, "firma_sessions", set)
    monkeypatch.setattr(sessions.uploads_gc, "drop_later", lambda names: None)
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE sessions (id TEXT PRIMARY KEY, source, created_source, hidden, "
                   "title, cwd, model, last_activity_at, started_at, message_count, model_config)")
        db.execute("CREATE TABLE messages (id INTEGER, session_id, role, content)")
        for sid, source, hidden in [(LOCAL, "local", 0), ("20261224_100000_abcd", "acp", 0),
                                    ("abc-12345", "acp", 0), ("secret123", "cli", 0),
                                    ("hidden123", "acp", 1)]:
            db.execute("INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                       (sid, source, "acp", hidden, "Alt", "/p", "m", 1, 1, 1, "{}"))
            db.execute("INSERT INTO messages VALUES (1,?,'user','Hallo')", (sid,))
    db.close()
    calls = []

    def cli(cmd, **kwargs):
        calls.append(cmd)
        with sqlite3.connect(path) as db:
            db.execute("DELETE FROM sessions WHERE id=?", (cmd[-1],))
        db.close()
        return SimpleNamespace(returncode=0, stdout="Deleted session")

    monkeypatch.setattr(subprocess, "run", cli)
    app = FastAPI()
    app.include_router(sessions.router)
    return TestClient(app), calls


@pytest.mark.parametrize("raw", [LOCAL, "20261224_100000_abcd", "abc-12345"])
def test_zyklus(bestand, raw):
    client, calls = bestand
    sid = "hermes-" + raw
    path = "/api/sessions/hermes/" + sid
    meta = "/api/sessions/" + sid
    assert client.post(meta + "/rename", json={"name": " Neu "}).json()["name"] == "Neu"
    for flag in (True, False):
        assert client.post(meta + "/archive", json={"archived": flag}).is_success
        row = next(r for r in client.get("/api/sessions").json() if r["id"] == sid)
        assert row["archived"] is flag and row["title"] == "Neu"
        assert client.get(path).json()["messages"][0]["text"] == "Hallo"
    assert client.delete(path).json() == {"deleted": True, "id": sid}
    assert not client.delete(path).is_success
    assert sid not in sessions.load_meta()["names"]
    assert len(client.get("/api/sessions").json()) == 2
    assert calls == [["test-hermes", "sessions", "delete", "--yes", raw]]


def test_kein_praefix_oder_fremdziel(bestand):
    _, calls = bestand
    for sid in (LOCAL[:20], "abc-123", "secret123", "hidden123", "--help", "abc-12345\n", "../abc-12345"):
        assert not hermes.delete_session(sid)
    assert not calls


def test_lauf_startet_beim_warten_auf_loeschsperre(bestand, monkeypatch):
    client, calls = bestand
    sid = "hermes-abc-12345"

    class Sperre:
        def __enter__(self):
            monkeypatch.setitem(runs.RUNS, "spaet", SimpleNamespace(session_id=sid, done=False))

        def __exit__(self, *exc):
            pass

    monkeypatch.setattr(hermes, "_DELETE_LOCK", Sperre())
    assert client.delete("/api/sessions/hermes/" + sid).status_code == 409
    assert not calls


def test_aktiv_und_unbestaetigt(bestand, monkeypatch):
    client, calls = bestand
    sid = "hermes-abc-12345"
    path = "/api/sessions/hermes/" + sid
    sessions.update_meta(sid, name="Behalten")
    run = SimpleNamespace(session_id=sid, done=False)
    monkeypatch.setitem(runs.RUNS, "test", run)
    assert client.delete(path).status_code == 409
    assert not calls
    run.done = True
    monkeypatch.setattr(subprocess, "run", lambda *a, **k: SimpleNamespace(returncode=0, stdout="not deleted"))
    assert not client.delete(path).is_success
    assert sessions.load_meta()["names"][sid] == "Behalten"


@pytest.mark.parametrize("project,sid", [("ordner", "abc-12345"), ("llm", "llm-12345678")])
def test_dateisitzung(bestand, project, sid, tmp_path):
    client, calls = bestand
    message = {"role": "user", "content": "Erster Text"}
    if project == "llm":
        path = tmp_path / f"{sid}.json"
        path.write_text(json.dumps({"id": sid, "messages": [message]}))
    else:
        path = sessions.PROJECTS_DIR / project / f"{sid}.jsonl"
        path.parent.mkdir(parents=True)
        path.write_text(json.dumps({"type": "user", "message": message, "cwd": "/p"}) + "\n")
    original = path.read_bytes()
    meta = "/api/sessions/" + sid
    url = f"/api/sessions/{project}/{sid}"
    for archived, name in [(True, "Alias"), (False, "")]:
        assert client.post(meta + "/rename", json={"name": name}).is_success
        assert client.post(meta + "/archive", json={"archived": archived}).is_success
        row = next(r for r in client.get("/api/sessions").json() if r["id"] == sid)
        assert row["archived"] is archived and row["title"] == (name or "Erster Text")
        assert client.get(url).json()["messages"][0]["text"] == "Erster Text"
        assert path.read_bytes() == original
    assert client.delete(url).json() == {"deleted": True, "id": sid}
    assert not path.exists() and not calls
