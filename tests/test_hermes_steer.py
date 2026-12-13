"""ACP ohne Modell: die beiden Prompt-Antworten kommen in beliebiger Reihenfolge."""
import asyncio
import json
from types import SimpleNamespace

import pytest

from server import hermes, runs
from server.routes import chat


def terminal(command):
    return {"sessionUpdate": "tool_call", "toolCallId": "t", "kind": "execute",
            "title": "terminal: sleep 90",
            "content": [{"type": "content", "content": {"type": "text", "text": "$ " + command}}]}


@pytest.mark.parametrize("pause", [terminal("sleep 90"), {
    "sessionUpdate": "tool_call", "toolCallId": "t", "kind": "other",
    "title": "process_manage: wait test", "rawInput": {"action": "wait", "session_id": "test"},
}])
@pytest.mark.parametrize("first", [0, 1])
def test_steer_im_selben_lauf(monkeypatch, first, pause):
    async def scenario():
        run = runs.Run("wait", ".")
        monkeypatch.setitem(runs.RUNS, run.id, run)
        run.stdin_closed = True  # kein Claude-stdin
        sess = run.hermes = hermes.AcpSession(".", session_id="sid")
        sent = []
        stream = asyncio.StreamReader()

        def feed(**msg):
            stream.feed_data((json.dumps(msg) + "\n").encode())

        def update(**data):
            feed(method="session/update", params={"sessionId": "sid", "update": data})

        def write(raw):
            msg = json.loads(raw)
            if msg["method"] == "session/load":
                update(sessionUpdate="available_commands_update", availableCommands=[{"name": "steer"}])
            if msg["method"] == "session/prompt":
                sent.append(msg)
                if len(sent) == 1:
                    update(**pause)
            else:
                feed(id=msg["id"], result={})

        async def start():
            sess._q = asyncio.Queue()
            sess.proc = SimpleNamespace(returncode=None, stdout=stream,
                                        stdin=SimpleNamespace(write=write, drain=lambda: asyncio.sleep(0)))
            asyncio.create_task(sess._reader())

        async def body():
            return {"message": "neuer Plan"}

        sess.start = start
        events = asyncio.Queue()
        run.subs.add(events)
        task = asyncio.create_task(sess._run("warte", run.emit, True, []))
        while (await events.get())["type"] != "tool":
            pass
        assert await chat.inject(run.id, SimpleNamespace(json=body)) == {"ok": True}
        assert sent[1]["params"] == {"sessionId": "sid", "prompt": [{"type": "text", "text": "/steer neuer Plan"}]}
        assert (await events.get())["type"] == "user_inject"
        feed(id=sent[first]["id"], result={"n": first})
        update(sessionUpdate="agent_message_chunk", content={"text": "weiter"})
        assert (await events.get())["text"] == "weiter"
        assert not task.done()
        feed(id=sent[1-first]["id"], result={"n": 1-first})
        assert await task == {"n": 0}
        assert len(sent) == 2
        stream.feed_eof()

    asyncio.run(asyncio.wait_for(scenario(), 2))


@pytest.mark.parametrize("case", ["parallel", "work", "unsupported", "media", "closed", "finished"])
def test_kein_einwurf_bei_unklarer_pause(monkeypatch, case):
    async def scenario():
        run = runs.Run("wait", ".")
        monkeypatch.setitem(runs.RUNS, run.id, run)
        sess = run.hermes = hermes.AcpSession(".", session_id="sid")
        sent = []
        sess._send = sent.append
        sess._can_steer = case != "unsupported"
        sess._q = asyncio.Queue()
        sess.proc = SimpleNamespace(returncode=None)
        prompt = asyncio.get_running_loop().create_future()
        sess._prompts = [prompt]
        if case == "finished":
            prompt.set_result({})
        updates = [terminal("sleep 90 && make" if case == "work" else "sleep 90")]
        if case == "parallel":
            updates.append(dict(terminal("make"), toolCallId="build"))
        if case == "closed":
            updates.append(dict(sessionUpdate="tool_call_update", toolCallId="t", status="completed"))
        for update in updates:
            await sess._handle({"method": "session/update", "params": {"update": update}}, run.emit, {}, True)

        async def body():
            return {"message": "neu", "jetzt": True, "images": ["a.png"] if case == "media" else []}

        assert (await chat.inject(run.id, SimpleNamespace(json=body))).status_code == 409
        assert not sent
        assert not any(e["type"] == "user_inject" for e in run.events)

    asyncio.run(scenario())


def test_hermes_bekommt_hinweis_zu_kurzen_wartephasen(monkeypatch):
    from server import core, genui
    monkeypatch.setattr(core, "persona_text", lambda: "Cody")
    monkeypatch.setattr(core, "anleitungen_text", lambda: "")
    monkeypatch.setattr(core, "lage_text", lambda: "")
    monkeypatch.setattr(genui, "regeln", lambda: "")
    monkeypatch.setattr(hermes, "soul_ist_unsere", lambda: False)
    assert "sleep" in hermes.soul_text()
    assert "sleep" in hermes.with_context("Hallo")
    assert hermes.strip_context(hermes.with_context("Hallo")) == "Hallo"
