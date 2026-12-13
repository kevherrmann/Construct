import datetime as dt

import pytest
from server import telegram_bot as bot


@pytest.fixture
def reminders(monkeypatch, tmp_path):
    monkeypatch.setattr(bot, 'STATE_FILE', tmp_path / 'state.json')
    monkeypatch.setattr(bot.cal, 'EVENTS_FILE', tmp_path / 'events.json')
    monkeypatch.setattr(bot.cfg, 'user_name', lambda: 'Test')
    bot.cal.add_event('2026-12-13', 'Test', '09:00')
    calls = []
    monkeypatch.setattr(bot, 'send', lambda _, text, token: calls.append(text) is None and len(calls) > 2)
    conf = dict(reminders=True, chat_id='test', reminder_hour=8, reminder_lead=30, token=None)
    return conf, calls


def test_failed_digest_and_ping_retry_once_successful(reminders):
    conf, calls = reminders
    for minute in [40, 41, 42]:
        bot.reminder_tick(conf, dt.datetime(2026, 12, 13, 8, minute))
    assert len(calls) == 4
    assert calls[0] == calls[2]
    assert calls[1].startswith('⏰') and calls[3].startswith('⏰')


def test_invalid_time_does_not_block_zero_lead(reminders, monkeypatch):
    conf, calls = reminders
    conf.update(reminder_lead=0, reminder_hour=12)
    events = bot.cal.events_on(dt.date(2026, 12, 13))
    monkeypatch.setattr(bot.cal, 'events_on', lambda day: [dict(time='00:70', title='bad'), *events])
    monkeypatch.setattr(bot, 'send', lambda _, text, token: calls.append(text) is None)
    for now in [(8, 59, 59), (9, 0, 10), (9, 1, 0)]:
        bot.reminder_tick(conf, dt.datetime(2026, 12, 13, *now))
    assert len(calls) == 1 and '09:00 Test' in calls[0]
