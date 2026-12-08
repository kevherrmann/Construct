"""Transkripte lesen und Modell-IDs zurückführen (server/sessions.py)."""
import json

from server.sessions import _last_model, _parse_transcript_lines, model_short


def jl(*events):
    return "\n".join(json.dumps(e) for e in events).encode()


def test_model_short_behaelt_volle_id_ohne_zusaetze():
    assert model_short("claude-opus-5-5") == "claude-opus-5-5"
    assert model_short("claude-haiku-4-5-20251001") == "claude-haiku-4-5"
    assert model_short("claude-opus-5-5[1m]") == "claude-opus-5-5"
    assert model_short("<synthetic>") == ""
    assert model_short("") == ""


def test_transkript_zeigt_nur_echte_nachrichten():
    data = jl(
        {"type": "user", "message": {"content": "Hallo"}},
        {"type": "user", "message": {"content": "<system-reminder>x</system-reminder>"}},
        {"type": "assistant", "message": {"content": [{"type": "text", "text": "Moin!"}]}},
        {"type": "summary", "summary": "egal"},
    ) + b"\nkaputte zeile\n"
    assert _parse_transcript_lines(data) == [
        {"role": "user", "text": "Hallo"},
        {"role": "assistant", "text": "Moin!"},
    ]


def test_letztes_modell_der_session():
    data = jl(
        {"type": "assistant", "message": {"model": "claude-sonnet-5", "content": "a"}},
        {"type": "assistant", "message": {"model": "claude-opus-5-5[1m]", "content": "b"}},
        {"type": "user", "message": {"content": "c"}},
    )
    assert _last_model(data) == "claude-opus-5-5"


def test_nachricht_zum_bearbeiten_wiederfinden(tmp_path, monkeypatch):
    from server import sessions

    sid = "abcd1234-0000-0000-0000-000000000000"
    proj = tmp_path / "proj"
    proj.mkdir()
    (proj / f"{sid}.jsonl").write_bytes(jl(
        {"type": "user", "uuid": "u1", "parentUuid": None, "message": {"content": "Hallo"}},
        {"type": "assistant", "uuid": "a1", "parentUuid": "u1", "message": {"content": "Moin"}},
        {"type": "user", "uuid": "u2", "parentUuid": "a1",
         "message": {"content": "Schau das an\n\n[Vom Nutzer hochgeladenes Bild: /x.png]"}},
        {"type": "assistant", "uuid": "a2", "parentUuid": "u2", "message": {"content": "Ok"}},
        {"type": "user", "uuid": "u3", "parentUuid": "a2", "message": {"content": "Hallo"}},
    ))
    monkeypatch.setattr(sessions, "PROJECTS_DIR", tmp_path)
    # erste Nachricht: kein Vorgänger → neue Sitzung
    assert sessions.find_prompt(sid, "Hallo", 0) == ("u1", None)
    # gleicher Text zum zweiten Mal
    assert sessions.find_prompt(sid, "Hallo", 1) == ("u3", "a2")
    # mit angehängtem Bild-Hinweis
    assert sessions.find_prompt(sid, "Schau das an", 0) == ("u2", "a1")
    assert sessions.find_prompt(sid, "Gibt es nicht", 0) is None
    assert sessions.find_prompt("../boese", "Hallo", 0) is None


def _zug(n):
    """Ein Zug: Frage, Bash-Aufruf, Ergebnis, Antwort."""
    return [
        {"type": "user", "uuid": f"u{n}", "cwd": "/arbeit", "message": {"content": f"Frage {n}"}},
        {"type": "assistant", "uuid": f"a{n}", "message": {"model": f"claude-opus-5-{n}", "content": [
            {"type": "tool_use", "id": f"t{n}", "name": "Bash", "input": {"command": f"echo {n}"}}]}},
        {"type": "user", "message": {"content": [
            {"type": "tool_result", "tool_use_id": f"t{n}", "content": f"aus {n}"}]}},
        {"type": "assistant", "uuid": f"b{n}", "message": {"model": f"claude-opus-5-{n}", "content": [
            {"type": "text", "text": f"Antwort {n}"}]}},
    ]


def test_mitschrift_liest_nur_den_anhang_und_bleibt_gleich(tmp_path, monkeypatch):
    """Häppchenweise gelesen kommt dasselbe heraus wie am Stück."""
    from server import sessions

    monkeypatch.setattr(sessions, "_MITSCHRIFTEN", {})
    f = tmp_path / "s.jsonl"
    f.write_bytes(jl(*_zug(1)) + b"\n")
    eins = sessions.mitschrift(f)
    assert [m["text"] for m in eins["messages"]] == ["Frage 1", "› [Tool: Bash]", "Antwort 1"]
    assert eins["offset"] == f.stat().st_size
    assert eins["model"] == "claude-opus-5-1"

    gelesen = []
    echt = sessions._zeile
    monkeypatch.setattr(sessions, "_zeile", lambda line: gelesen.append(line) or echt(line))
    halb = jl(*_zug(2)) + b"\n" + b'{"type": "assistant", "message": {"content": "noch nicht fer'
    with f.open("ab") as fh:
        fh.write(halb)
    zwei = sessions.mitschrift(f)
    assert len(gelesen) == 4                      # nur die vier neuen ganzen Zeilen
    # Die halbe letzte Zeile zählt nicht mit: der Live-Tail setzt davor an.
    assert zwei["offset"] == f.stat().st_size - len(halb.rsplit(b"\n", 1)[1])
    data = f.read_bytes().rsplit(b"\n", 1)[0]
    assert zwei["messages"] == sessions._parse_transcript_lines(data)
    assert zwei["model"] == sessions._last_model(data) == "claude-opus-5-2"
    assert zwei["werkstatt"] == sessions.werkstatt_aus_transcript(data)
    assert [b["output"] for b in zwei["werkstatt"]["befehle"]] == ["aus 1", "aus 2"]
    assert zwei["werkstatt"]["cwd"] == "/arbeit"
    # Was herausgegeben wurde, ändert sich nicht mehr nachträglich.
    assert len(eins["messages"]) == 3


def test_mitschrift_faengt_nach_umschreiben_von_vorn_an(tmp_path, monkeypatch):
    from server import sessions

    monkeypatch.setattr(sessions, "_MITSCHRIFTEN", {})
    f = tmp_path / "s.jsonl"
    f.write_bytes(jl(*_zug(1), *_zug(2)) + b"\n")
    assert len(sessions.mitschrift(f)["messages"]) == 6
    # Gleiche Datei, anderer Inhalt, sogar länger: am Stück davor fällt es auf.
    f.write_bytes(jl(*_zug(7), *_zug(8), *_zug(9)) + b"\n")
    neu = sessions.mitschrift(f)
    assert [m["text"] for m in neu["messages"]][0] == "Frage 7"
    assert len(neu["messages"]) == 9
    # Kürzer geworden
    f.write_bytes(jl(*_zug(3)) + b"\n")
    assert [m["text"] for m in sessions.mitschrift(f)["messages"]][::2] == ["Frage 3", "Antwort 3"]


def test_mitschrift_haelt_nur_wenige_sessions(tmp_path, monkeypatch):
    from server import sessions

    monkeypatch.setattr(sessions, "_MITSCHRIFTEN", {})
    for i in range(sessions.MITSCHRIFTEN_MAX + 3):
        f = tmp_path / f"s{i}.jsonl"
        f.write_bytes(jl(*_zug(i)) + b"\n")
        sessions.mitschrift(f)
    assert len(sessions._MITSCHRIFTEN) == sessions.MITSCHRIFTEN_MAX
    assert str(tmp_path / "s0.jsonl") not in sessions._MITSCHRIFTEN


def test_mitschrift_kennt_die_laenge_der_session(tmp_path, monkeypatch):
    from server import sessions
    monkeypatch.setattr(sessions, "_MITSCHRIFTEN", {})
    f = tmp_path / "s.jsonl"
    nutzung = {"input_tokens": 5, "cache_read_input_tokens": 1000, "cache_creation_input_tokens": 200}
    f.write_bytes(jl(
        {"type": "user", "message": {"content": "Hallo"}},
        {"type": "assistant", "message": {"model": "claude-opus-5-5", "usage": nutzung,
                                          "content": [{"type": "text", "text": "Moin"}]}},
        {"type": "assistant", "isSidechain": True,
         "message": {"usage": {"input_tokens": 99999}, "content": []}},
    ) + b"\n")
    assert sessions.mitschrift(f)["ctx"] == 1205
    with f.open("ab") as fh:   # nach dem Zusammenfassen wieder kürzer
        fh.write(jl({"type": "assistant", "message": {"usage": {"input_tokens": 300}, "content": []}}) + b"\n")
    assert sessions.mitschrift(f)["ctx"] == 300
