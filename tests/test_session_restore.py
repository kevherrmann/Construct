"""Probe einer Wiederherstellung in einen leeren, getrennten Datenbestand."""
import json
import shutil
import sqlite3
from contextlib import closing

from server import local_state, sessions, uploads_gc


def test_wiederherstellung_mit_anhang_und_wal(tmp_path, monkeypatch):
    quelle, kopie = tmp_path / "quelle", tmp_path / "kopie"
    for basis in (quelle, kopie):
        (basis / "projects" / "p").mkdir(parents=True)
        (basis / "uploads").mkdir()
    sid = "test-chat-001"
    meta = quelle / "sessions_meta.json"
    monkeypatch.setattr(sessions, "SESS_META", meta)
    datei = f"projects/p/{sid}.jsonl"
    nachricht = {"type": "user", "message": {"role": "user", "content": "Anhang /uploads/test.pdf"}}
    (quelle / datei).write_text(json.dumps(nachricht) + "\n", encoding="utf-8")
    (quelle / "uploads/test.pdf").write_bytes(b"probe")
    (quelle / "uploads/test.pdf.txt").write_bytes(b"auszug")
    sessions.update_meta(sid, name="vorher")
    db = local_state.database_path(meta)
    with closing(sqlite3.connect(db)) as src:
        src.execute("PRAGMA journal_mode=WAL")
        src.execute("PRAGMA wal_autocheckpoint=0")
        src.execute("UPDATE session_meta SET name=?, archived=1 WHERE sid=?", ("Grüße", sid))
        src.commit()
        assert db.with_name(db.name + "-wal").stat().st_size > 0
        with closing(sqlite3.connect(kopie / db.name)) as dst:
            src.backup(dst)
            assert dst.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    for rel in (datei, "uploads/test.pdf", "uploads/test.pdf.txt"):
        shutil.copyfile(quelle / rel, kopie / rel)
    sessions.delete_meta(sid)
    monkeypatch.setattr(sessions, "SESS_META", kopie / meta.name)
    assert sessions.load_meta() == {"names": {sid: "Grüße"}, "archived": [sid]}
    assert sessions.mitschrift(kopie / datei)["messages"][0]["text"] == nachricht["message"]["content"]
    monkeypatch.setattr(uploads_gc, "UPLOAD_DIR", kopie / "uploads")
    monkeypatch.setattr(uploads_gc, "PROJECTS_DIR", kopie / "projects")
    monkeypatch.setattr(uploads_gc, "BASE_DIR", kopie)
    monkeypatch.setenv("HERMES_HOME", str(kopie / "hermes"))
    assert uploads_gc.drop_unused({"test.pdf"}) == []
    for name in ("test.pdf", "test.pdf.txt"):
        assert (kopie / "uploads" / name).read_bytes() == (quelle / "uploads" / name).read_bytes()
