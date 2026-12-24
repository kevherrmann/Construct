"""Modellwahl mit synthetischem ACP-Strom, ohne Agentenprozess."""
import asyncio
import json
from types import SimpleNamespace

import pytest

from server import hermes


async def lauf(sid, model, antwort, gesendet):
    session = hermes.AcpSession(".", session_id=sid, model=model)
    stream = asyncio.StreamReader()

    def write(raw):
        msg = json.loads(raw)
        gesendet.append(msg)
        reply = {
            "initialize": {"result": {}},
            "session/new": {"result": {"sessionId": "sid"}},
            "session/load": {"result": {"models": {"currentModelId": "test:alt"}}},
            "session/set_model": antwort,
            "session/prompt": {"result": {"stopReason": "end_turn"}},
        }[msg["method"]]
        data = {"jsonrpc": "2.0", "id": msg["id"], **reply}
        stream.feed_data((json.dumps(data) + "\n").encode())

    async def start():
        session._q = asyncio.Queue()
        session.proc = SimpleNamespace(stdout=stream, stdin=SimpleNamespace(
            write=write, drain=lambda: asyncio.sleep(0)))

    session.start = start
    reader = asyncio.create_task(session._reader())
    try:
        return await session._run("Testnachricht", lambda event: None, False, [])
    finally:
        stream.feed_eof()
        await reader


@pytest.mark.parametrize("sid", ["", "sid"])
def test_abgelehnte_modellwahl_sendet_keinen_prompt(sid):
    gesendet = []
    antwort = {"error": {"code": -32602, "message": "Modell nicht verfügbar"}}
    with pytest.raises(hermes.AcpError, match="test:neu.*nicht gesendet"):
        asyncio.run(lauf(sid, "test:neu", antwort, gesendet))
    assert [m["method"] for m in gesendet] == [
        "initialize", "session/load" if sid else "session/new", "session/set_model"]
    assert gesendet[-1]["params"] == {"sessionId": "sid", "modelId": "test:neu"}


@pytest.mark.parametrize("model", ["test:neu", ""])
def test_bestaetigte_oder_offene_modellwahl_sendet_einmal(model):
    gesendet = []
    result = asyncio.run(lauf("sid", model, {"result": {}}, gesendet))
    assert result == {"stopReason": "end_turn"}
    wahl = ["session/set_model"] if model else []
    assert [m["method"] for m in gesendet] == [
        "initialize", "session/load", *wahl, "session/prompt"]
