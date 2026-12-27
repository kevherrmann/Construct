"""Hermes ACP: Kompression endet erst nach dem letzten Werkzeug."""
import asyncio
import json
import sqlite3
import time
from types import SimpleNamespace

import pytest

from server import hermes


BUSY = ("Context compression is already running for this session. Please retry in a moment \u2014 "
        "your next message will be processed once the concurrent compression finishes.")


@pytest.mark.parametrize("case", ["resume", "changed", "repeat", "ordinary", "quote", "cancel", "foreign",
                                  "prepared", "failed", "unverified", "lost", "stale"])
def test_compression(tmp_path, monkeypatch, case):
    path = tmp_path / "state.db"
    monkeypatch.setattr(hermes, "_db_path", lambda: path)
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE compression_locks(session_id TEXT, expires_at REAL);
        CREATE TABLE messages(id INTEGER PRIMARY KEY, session_id TEXT, active INTEGER,
                              role TEXT, message_uid TEXT, content TEXT, tool_call_id TEXT);
        INSERT INTO messages VALUES(1,'sid',1,'user','a','Bild erstellen',NULL);
        INSERT INTO messages VALUES(2,'sid',1,'tool','b','Bild gespeichert','x');
    """)
    log = tmp_path / "logs" / "agent.log"
    log.parent.mkdir()

    def record(event, sid="sid"):
        stamp = time.strftime("%Y-%m-%d %H:%M:%S")
        with log.open("a") as f:
            f.write(f"{stamp},000 INFO agent.prepared_compaction: prepared compaction: "
                    f"pass {event} session={sid} window=0-371\n")

    if case == "stale":
        record("started")
        record("completed")
    elif case in ("prepared", "failed", "lost"):
        record("cancelled")
        record("started")
        record("completed", "sid-other")
    elif case != "unverified":
        db.execute("INSERT INTO compression_locks VALUES('sid',?)", (time.time() + 300,))
    db.commit()
    sent, events = [], []

    async def scenario():
        sess = hermes.AcpSession(".", session_id="sid")
        stream = asyncio.StreamReader()
        checked = asyncio.Event()
        loop = asyncio.get_running_loop()
        read_tail = hermes._compression_tail

        def observe(sid):
            row = read_tail(sid)
            loop.call_soon_threadsafe(checked.set)
            return row

        monkeypatch.setattr(hermes, "_compression_tail", observe)

        def feed(**msg):
            stream.feed_data((json.dumps(msg) + "\n").encode())

        def update(**data):
            feed(method="session/update", params={"sessionId": "sid", "update": data})

        def write(raw):
            msg = json.loads(raw)
            if "method" not in msg:
                assert msg["result"]["outcome"]["optionId"] == "deny"
                return
            if msg["method"] == "session/prompt":
                assert msg["params"]["sessionId"] == "sid"
                sent.append(msg["params"]["prompt"])
                if len(sent) == 1:
                    update(sessionUpdate="tool_call", toolCallId="y" if case == "foreign" else "x", title="bild.py")
                else:
                    assert not db.execute("SELECT * FROM compression_locks").fetchall()
                if len(sent) == 1 or case == "repeat":
                    if case != "ordinary":
                        update(sessionUpdate="agent_message_chunk", content={"text": BUSY})
                    if case != "quote":
                        feed(id=msg["id"], error={"code": -32603, "message": "Internal error"})
                        return
                else:
                    feed(id=77, method="session/request_permission", params={"sessionId": "sid", "options": [
                        {"optionId": "allow_session", "kind": "allow_always"},
                        {"optionId": "deny", "kind": "reject_once"}]})
                    update(sessionUpdate="agent_message_chunk", content={"text": "Bild gespeichert"})
            feed(id=msg["id"], result={"stopReason": "end_turn"})

        async def start():
            sess._q = asyncio.Queue()
            sess.proc = SimpleNamespace(returncode=None, stdout=stream,
                                        stdin=SimpleNamespace(write=write, drain=lambda: asyncio.sleep(0)))
            asyncio.create_task(sess._reader())

        sess.start = start
        task = asyncio.create_task(sess._run("Bild erstellen", events.append, True, []))
        if case in ("ordinary", "quote"):
            if case == "ordinary":
                with pytest.raises(hermes.AcpError, match="Internal error"):
                    await task
            else:
                await task
                assert {"type": "text", "text": BUSY} in events
            return
        if case in ("foreign", "unverified", "stale"):
            with pytest.raises(hermes.AcpError, match="Kontext|context"):
                await task
            return
        await checked.wait()
        if task.done():
            await task
        assert len(sent) == 1
        if case == "cancel":
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            return
        if case == "lost":
            await asyncio.sleep(0.1)
            log.unlink()
        if case in ("prepared", "failed"):
            await asyncio.sleep(0.1)
            assert len(sent) == 1, "Follow-up sent while Hermes was still preparing the summary"
            record("completed" if case == "prepared" else "failed")
        if case == "changed":
            db.execute("INSERT INTO messages VALUES(3,'sid',1,'user','c','Stopp',NULL)")
        db.execute("DELETE FROM compression_locks")
        db.commit()
        if case in ("changed", "repeat", "failed", "lost"):
            with pytest.raises(hermes.AcpError, match="Kontext|context"):
                await task
        else:
            assert (await task)["stopReason"] == "end_turn"
            assert events[-1] == {"type": "text", "text": "Bild gespeichert"}
        assert BUSY not in str(events)

    try:
        asyncio.run(asyncio.wait_for(scenario(), 5))
        assert len(sent) == (2 if case in ("resume", "repeat", "prepared") else 1)
        if len(sent) == 2:
            assert "Bild erstellen" not in str(sent[1])
    finally:
        db.close()


def test_new_message_during_completion_check(monkeypatch):
    tail = ("x", 0)
    statuses = iter([b"started", b"completed"])

    def read_pass(sid):
        nonlocal tail
        status = next(statuses)
        if status == b"completed":
            tail = None  # Eine neue Nutzernachricht ist jetzt der letzte Eintrag.
        return b"start", status

    monkeypatch.setattr(hermes, "_prepared_pass", read_pass)
    monkeypatch.setattr(hermes, "_compression_tail", lambda sid: tail)
    assert not asyncio.run(hermes._wait_compression("sid", {"x"}))
