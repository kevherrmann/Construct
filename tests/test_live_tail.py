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


def test_process_notice_is_not_kevin(client, db):
    db.executemany('INSERT INTO messages(session_id,role,content,display_kind) VALUES (?,?,?,?)', [
        (SID, 'user', 'Befehl und Ausgabe', 'process_complete'),
        (SID, 'user', '[IMPORTANT: echte Frage]', None)])
    tail = client.get(TAIL + '?offset=8').json()
    assert tail['messages'] == [{'role': 'user', 'text': '[IMPORTANT: echte Frage]'}]
    assert tail['offset'] == 10
    assert 'Befehl und Ausgabe' not in client.get('/api/sessions/hermes/hermes-' + SID).text


def test_retry_after_incomplete_is_not_user_input(client, db):
    nudge = ('[System: Your previous response contained only internal reasoning and never produced a '
             'visible answer or tool call. Do not keep thinking. Produce your final answer as plain text '
             'now (or make the tool call you were planning).]')
    db.execute('ALTER TABLE messages ADD COLUMN platform_message_id')
    db.executemany('INSERT INTO messages(session_id,role,content,display_kind,finish_reason,platform_message_id) '
                   'VALUES (?,?,?,?,?,?)', [
        (SID, 'user', 'intern', 'process_complete', None, 'proc'),
        (SID, 'assistant', '', None, 'incomplete', None),
        (SID, 'user', nudge, None, None, None),
        (SID, 'assistant', 'Fertig', None, 'stop', None)])
    tail = client.get(TAIL + '?offset=10').json()
    assert tail['messages'] == [{'role': 'assistant', 'text': 'Fertig'}]
    assert tail['offset'] == 12
    assert client.get(TAIL + '?offset=12').json()['messages'] == []
    assert hermes.session_messages(SID) == [{'role': 'assistant', 'text': 'Zwischenstand'}, *tail['messages']]
    db.executemany('INSERT INTO messages(session_id,role,content,finish_reason,platform_message_id) '
                   'VALUES (?,?,?,?,?)', [
        (SID, 'assistant', '', 'incomplete', None),
        (SID, 'user', nudge, None, 'real'),
        (SID, 'user', nudge, None, None),
        (SID, 'user', '[System: echte Frage]', None, None)])
    assert [m['text'] for m in hermes.session_tail(SID, 12)['messages']] == [
        nudge, nudge, '[System: echte Frage]']
    db.executemany('INSERT INTO messages(session_id,role,content,display_kind,finish_reason) VALUES (?,?,?,?,?)', [
        (SID, 'user', 'intern', 'async_delegation_complete', None),
        (SID, 'assistant', '', None, 'incomplete'),
        (SID, 'user', nudge, None, None)])
    waiting = hermes.session_tail(SID, 16)
    assert waiting['pending'] and waiting['messages'] == []
    assert waiting['offset'] == 19


def test_stale_report_still_delivers_late_answer(client, db):
    db.execute("INSERT INTO messages(session_id,role,content,display_kind,timestamp) "
               "VALUES (?, 'user','intern','async_delegation_complete',100)", (SID,))
    result = client.get(TAIL + '?offset=8').json()
    assert not result['pending']
    assert result['reportStatus'] == 'missing'
    db.execute("INSERT INTO messages(session_id,role,content,finish_reason) VALUES (?, 'assistant','Fertig','stop')", (SID,))
    assert hermes.session_tail(SID, result['offset'])['messages'][0]['text'] == 'Fertig'


@pytest.mark.parametrize('auto,expected', [(True, 'allow_once'), (False, 'deny')])
def test_permission_after_first_reply(auto, expected, monkeypatch):
    from types import SimpleNamespace

    async def scenario():
        session = hermes.AcpSession('.', session_id=SID)
        session._q = asyncio.Queue()
        replies = []
        session.proc = SimpleNamespace(stdin=SimpleNamespace(
            write=lambda b: replies.append(json.loads(b)), drain=lambda: asyncio.sleep(0)))
        opts = [{'optionId': 'allow_once', 'kind': 'allow_once'}, {'optionId': 'deny', 'kind': 'reject_once'}]
        await session._q.put({'id': 42, 'method': 'session/request_permission',
                              'params': {'sessionId': SID, 'options': opts}})
        monkeypatch.setattr(hermes, 'session_tail', lambda *args, **kw: {
            'offset': 42, 'background': 0 if replies else 1, 'pending': False, 'messages': []})
        events = []
        await asyncio.wait_for(session.finish_background(events.append, auto), 3)
        assert replies[0]['result']['outcome']['optionId'] == expected
        assert [e['count'] for e in events if e['type'] == 'background'] == [1, 0]

    asyncio.run(scenario())


def test_run_keeps_acp_open_for_late_edit_and_reports_once(db, monkeypatch, tmp_path):
    from types import SimpleNamespace

    async def scenario():
        run = runs.Run('late-edit', str(tmp_path))
        run.images = []
        session = hermes.AcpSession(str(tmp_path), session_id=SID)
        stream = asyncio.StreamReader()
        events = []

        def feed(**msg):
            stream.feed_data((json.dumps(msg) + '\n').encode())

        def request():
            feed(id=100, method='session/request_permission', params={'sessionId': SID, 'options': [
                {'optionId': 'allow_once', 'kind': 'allow_once'}, {'optionId': 'deny', 'kind': 'reject_once'}]})

        def write(raw):
            msg = json.loads(raw)
            if msg.get('method') == 'session/prompt':
                db.execute("INSERT INTO sessions VALUES (?, 'subagent', NULL)", (SID,))
                feed(method='session/update', params={'sessionId': SID, 'update': {
                    'sessionUpdate': 'agent_message_chunk', 'content': {'text': 'Zwischenstand'}}})
                feed(id=msg['id'], result={'stopReason': 'end_turn'})
                asyncio.get_running_loop().call_later(0.05, request)
            elif msg['id'] == 100:
                events.append(msg['result']['outcome']['optionId'])
                db.execute('UPDATE sessions SET ended_at=10')
                db.execute("INSERT INTO messages(session_id,role,content,finish_reason) "
                           "VALUES (?, 'assistant','Bericht','stop')", (SID,))
            else:
                feed(id=msg['id'], result={})

        async def start():
            session._q = asyncio.Queue()
            session.proc = SimpleNamespace(returncode=None, stdout=stream, kill=lambda: events.append('kill'),
                                           stdin=SimpleNamespace(write=write, drain=lambda: asyncio.sleep(0)))
            asyncio.create_task(session._reader())

        monkeypatch.setattr(session, 'start', start)
        monkeypatch.setattr(hermes, 'lokale_persona', lambda: '')
        monkeypatch.setattr(hermes, 'sync_soul', lambda *_: None)
        monkeypatch.setattr(hermes_runs, 'maybe_notify', lambda *_: None)
        await asyncio.wait_for(hermes_runs.run_hermes(run, session, 'Test', True), 4)
        stream.feed_eof()
        assert events == ['allow_once', 'kill']
        assert run.done and run.events[-1]['type'] == 'done'
        tail = hermes.session_tail(SID, run.events[-1]['offset'])
        assert tail['messages'] == [{'role': 'assistant', 'text': 'Bericht'}]
        assert not hermes.session_tail(SID, tail['offset'])['messages']

    asyncio.run(scenario())


def test_blocked_write_is_visible_without_internal_text(client, db):
    db.execute("INSERT INTO messages(session_id,role,content,display_kind,timestamp) "
               "VALUES (?, 'user',?,'async_delegation_complete',100)",
               (SID, 'Edit approval denied by ACP client; file was not modified. Intern'))
    result = client.get(TAIL + '?offset=8').json()
    assert result['reportStatus'] == 'blocked'
    assert result['messages'] == []


def test_unknown_permissions_never_granted():
    options = {'options': [{'optionId': 'allow_always', 'kind': 'allow_always'}]}
    assert not hermes._permission_choice(options, False)
    assert not hermes._permission_choice(options, True)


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
