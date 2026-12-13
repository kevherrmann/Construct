"""Verspätete Antworten müssen ab dem Stand der sichtbaren Antwort nachkommen."""
import asyncio
import json
import sqlite3
from contextlib import closing

import pytest

from server import hermes, hermes_runs, runs
from server.routes import sessions


SID = 'local-' + 'a' * 64
TAIL = '/api/session_tail/hermes-' + SID


@pytest.fixture
def db(tmp_path, monkeypatch):
    path = tmp_path / 'state.db'
    monkeypatch.setattr(hermes, '_db_path', lambda: path)
    with closing(sqlite3.connect(path, isolation_level=None)) as con:
        con.execute('CREATE TABLE messages (id INTEGER PRIMARY KEY, session_id, role, content, '
                    'timestamp, active DEFAULT 1, tool_calls, tool_name, message_uid, display_kind, finish_reason)')
        con.execute('CREATE TABLE sessions (parent_session_id, source, ended_at)')
        con.execute("INSERT INTO messages(id,session_id,role,content,message_uid,finish_reason) "
                    "VALUES (8,?,'assistant','Zwischenstand','uid8','stop')", (SID,))
        yield con


def test_hermes_delayed_report(client, db):
    detail = client.get('/api/sessions/hermes/hermes-' + SID).json()
    assert detail['offset'] == 8
    db.execute("INSERT INTO sessions VALUES (?, 'subagent', NULL)", (SID,))
    assert client.get(TAIL + '?offset=8').json()['background'] == 1
    db.execute('UPDATE sessions SET ended_at=10')
    db.executemany('INSERT INTO messages(session_id,role,content,display_kind) VALUES (?,?,?,?)', [
        ('other', 'assistant', 'fremd', None), (SID, 'tool', 'intern', None),
        (SID, 'user', 'intern', 'async_delegation_complete')])
    midway = client.get(TAIL + '?offset=8').json()
    assert midway['messages'] == [] and midway['pending']
    db.execute("INSERT INTO messages(session_id,role,content,finish_reason) VALUES (?, 'assistant','Fertig','stop')", (SID,))
    result = client.get(TAIL + '?offset=8').json()
    assert result['messages'] == [{'role': 'assistant', 'text': 'Fertig'}]
    assert not result['background'] and not result['pending']
    assert client.get(TAIL + '?offset=12').json()['messages'] == []
    assert client.get(TAIL).json()['offset'] == 12
    assert client.get(TAIL + '?offset=8').status_code == 200
    assert client.get(TAIL + '!').status_code == 400


def test_done_carries_visible_position_even_if_followup_already_saved(db, monkeypatch, tmp_path):
    monkeypatch.setattr(hermes_runs, 'maybe_notify', lambda run: None)

    class Session:
        session_id = SID

        async def run(self, prompt, emit, **kwargs):
            emit({'type': 'text', 'text': 'Zwischenstand'})
            db.execute("INSERT INTO messages(session_id,role,content,display_kind) "
                       "VALUES (?, 'user','intern','async_delegation_complete')", (SID,))
            db.execute("INSERT INTO messages(session_id,role,content,finish_reason) "
                       "VALUES (?, 'assistant','Fertig','stop')", (SID,))

        def kill(self):
            pass

    run = runs.Run('delayed', str(tmp_path))
    run.images = []
    asyncio.run(hermes_runs.run_hermes(run, Session(), 'test', False))
    assert run.events[-1]['offset'] == 8
    assert hermes.session_tail(SID, 8)['messages'][0]['text'] == 'Fertig'


def test_compaction_no_replay(client, db):
    db.execute('UPDATE messages SET active=0')
    db.execute("INSERT INTO messages(session_id,role,content,message_uid) VALUES (?, 'assistant','Zwischenstand','uid8')", (SID,))
    assert client.get(TAIL + '?offset=8').json()['messages'] == []


def test_claude_half_line_at_first_sync(client, tmp_path, monkeypatch):
    monkeypatch.setattr(sessions, 'PROJECTS_DIR', tmp_path)
    folder = tmp_path / 'project'
    folder.mkdir()
    path = folder / '12345678.jsonl'
    url = '/api/session_tail/12345678'
    line = json.dumps({'type': 'assistant', 'message': {'content': 'Fertig'}}).encode() + b'\n'
    path.write_bytes(b'{}\n' + line[:9])
    offset = client.get(url).json()['offset']
    assert offset == 3
    path.write_bytes(b'{}\n' + line)
    delta = client.get(url + '?offset=3').json()
    assert delta['messages'] == [{'role': 'assistant', 'text': 'Fertig'}]
    assert client.get(url + '?offset=' + str(delta['offset'])).json()['messages'] == []
