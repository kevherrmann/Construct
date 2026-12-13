"""Lokale Zustände: parallele Clients und Übernahme älterer Installationen."""
import json
from concurrent.futures import ThreadPoolExecutor

import pytest

from server import sessions


def test_session_import_and_field_updates(tmp_path, monkeypatch, client):
    source = tmp_path / 'sessions_meta.json'
    monkeypatch.setattr(sessions, 'SESS_META', source)
    original = json.dumps({'names': {'a': 'Erster Titel'}, 'archived': ['b']})
    source.write_text(original, encoding='utf-8')
    assert sessions.load_meta() == {'names': {'a': 'Erster Titel'}, 'archived': ['b']}
    assert client.post('/api/sessions/a/archive', json={'archived': True}).json()['archived']
    assert client.post('/api/sessions/b/rename', json={'name': 'Zweiter'}).json()['name'] == 'Zweiter'
    assert source.read_text(encoding='utf-8') == original
    assert sessions.load_meta() == {'names': {'a': 'Erster Titel', 'b': 'Zweiter'}, 'archived': ['a', 'b']}
    assert client.post('/api/sessions/a/rename', json={'name': ''}).status_code == 200
    assert client.post('/api/sessions/b/archive', json={'archived': False}).status_code == 200
    assert sessions.load_meta() == {'names': {'b': 'Zweiter'}, 'archived': ['a']}


def test_parallel_clients_keep_both_fields(tmp_path, monkeypatch):
    monkeypatch.setattr(sessions, 'SESS_META', tmp_path / 'sessions_meta.json')
    with ThreadPoolExecutor(8) as pool:
        writes = [pool.submit(sessions.update_meta, str(i), **field)
                  for i in range(12) for field in [{'archived': True}, {'name': f'Titel {i}'}]]
        for future in writes:
            future.result()
    meta = sessions.load_meta()
    assert set(meta['archived']) == {str(i) for i in range(12)}
    assert meta['names'] == {str(i): f'Titel {i}' for i in range(12)}
    sessions.delete_meta('1')
    meta = sessions.load_meta()
    assert '1' not in meta['names'] and '1' not in meta['archived']


def test_bad_migration_can_be_repaired(tmp_path, monkeypatch):
    source = tmp_path / 'sessions_meta.json'
    monkeypatch.setattr(sessions, 'SESS_META', source)
    source.write_text('{"archived": "broken"}', encoding='utf-8')
    with pytest.raises(ValueError):
        sessions.update_meta('a', name='Nicht schreiben')
    source.write_text('{"archived": ["b"]}', encoding='utf-8')
    assert sessions.load_meta().get('archived') == ['b']
    assert not sessions.load_meta().get('names')


def test_task_claim_and_legacy_import(tmp_path, monkeypatch):
    import time
    from server import scheduler
    source = tmp_path / 'tasks_state.json'
    monkeypatch.setattr(scheduler, 'TASK_STATE', source)
    old = json.dumps({'a:2030-01-02': int(time.time())})
    source.write_text(old, encoding='utf-8')
    with ThreadPoolExecutor(8) as pool:
        won = list(pool.map(scheduler.claim_task, ['b:2030-01-02'] * 16))
    assert won.count(True) == 1
    assert not scheduler.claim_task('a:2030-01-02')
    assert scheduler.claim_task('a:2030-01-03')
    assert source.read_text(encoding='utf-8') == old


def test_independent_imports_and_yearly_task(tmp_path, monkeypatch):
    import datetime
    from server import scheduler
    import cal

    monkeypatch.setattr(cal, 'EVENTS_FILE', tmp_path / 'events.json')
    today = datetime.date.today().isoformat()
    event = cal.add_event(today, 'Auftrag', '00:00', repeat='yearly', prompt='Test')
    cal.add_event(today, 'Ohne Auftrag', '00:00')
    sessions.update_meta('abc', name='Sitzung')
    assert scheduler._due_tasks() == [(event, f"{event['id']}:{today}")]
    assert scheduler.claim_task(f"{event['id']}:{today}")
    assert scheduler._due_tasks() == []
    assert sessions.load_meta()['names'] == {'abc': 'Sitzung'}


def test_corrupt_task_history_blocks_replay(tmp_path, monkeypatch):
    from server import scheduler
    source = tmp_path / 'tasks_state.json'
    monkeypatch.setattr(scheduler, 'TASK_STATE', source)
    source.write_text('{', encoding='utf-8')
    with pytest.raises(ValueError):
        scheduler.claim_task('id:2030-01-02')
    assert source.read_text(encoding='utf-8') == '{'
    source.write_text('{}', encoding='utf-8')
    assert scheduler.claim_task('id:2030-01-02')

