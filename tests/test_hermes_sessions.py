"""Hermes-Sitzungen in der Session-Liste: alte und neue Datenbank-Schemata."""
import sqlite3

import pytest

from server import hermes


def _db(pfad, mit_created_source: bool):
    con = sqlite3.connect(pfad)
    extra = ", created_source TEXT" if mit_created_source else ""
    con.execute("CREATE TABLE sessions (id TEXT, source TEXT, title TEXT, cwd TEXT, model TEXT, "
                "last_activity_at REAL, started_at REAL, message_count INT, model_config TEXT, "
                f"hidden INT{extra})")
    con.execute("CREATE TABLE messages (id TEXT, session_id TEXT, role TEXT, content TEXT)")
    return con


@pytest.mark.parametrize("neu", [True, False])
def test_acp_sitzungen_auch_mit_gateway_quelle(tmp_path, monkeypatch, neu):
    pfad = tmp_path / "state.db"
    con = _db(pfad, neu)
    zeilen = [("acp-alt", "acp", "Alt", 1.0), ("subagent-x", "subagent", "Sub", 3.0),
              ("oneshot-x", "oneshot", "Einmal", 4.0)]
    for sid, src, titel, t in zeilen:
        werte = (sid, src, titel, "/p", "m", t, t, 1, "{}", 0) + (("acp" if src == "acp" else src,) if neu else ())
        con.execute(f"INSERT INTO sessions VALUES ({','.join('?' * len(werte))})", werte)
    if neu:
        # So legt Hermes ab Dezember 2026 einen Editor-Chat über den Gateway an.
        con.execute("INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    ("local-abc", "local", "Neu", "/p", "m", 2.0, 2.0, 5, "{}", 0, "acp"))
        # Ein lokaler Chat, der nicht aus ACP stammt, gehört nicht dazu.
        con.execute("INSERT INTO sessions VALUES (?,?,?,?,?,?,?,?,?,?,?)",
                    ("local-cli", "local", "CLI", "/p", "m", 5.0, 5.0, 5, "{}", 0, "cli"))
    con.commit()
    con.close()
    monkeypatch.setattr(hermes, "_db_path", lambda: pfad)

    ids = [s["id"] for s in hermes.list_sessions()]
    assert ids == (["hermes-local-abc", "hermes-acp-alt"] if neu else ["hermes-acp-alt"])


def test_modell_der_sitzung_fuer_die_auswahl(tmp_path, monkeypatch):
    """Beim Öffnen muss das Modell der Sitzung zurück in die Auswahl, sonst geht die
    nächste Nachricht still an das zuletzt gewählte Claude-Modell (13.12.2026)."""
    pfad = tmp_path / "state.db"
    con = sqlite3.connect(pfad)
    con.execute("CREATE TABLE sessions (id TEXT, model TEXT, model_config TEXT, "
                "billing_provider TEXT, billing_base_url TEXT)")
    con.executemany("INSERT INTO sessions VALUES (?,?,?,?,?)", [
        ("abo", "gpt-6.3-astra", '{"_context_route": {"provider": "openai-codex"}}', "openai-codex", ""),
        ("alt", "gpt-6.2-sol", '{"provider": "openai-codex"}', None, None),
        ("gem", "gemini-2.5-flash", "{}", "gemini", ""),
        ("lokal", "gemma3:12b", "{}", "custom", "http://127.0.0.1:11434/v1/"),
        ("fremd", "x", "{}", "custom", "http://127.0.0.1:8790/v1"),
        ("leer", "", "{}", "gemini", ""),
    ])
    con.commit()
    con.close()
    monkeypatch.setattr(hermes, "_db_path", lambda: pfad)

    assert hermes.session_model("abo") == "openai-codex:gpt-6.3-astra"
    assert hermes.session_model("alt") == "openai-codex:gpt-6.2-sol"
    assert hermes.session_model("gem") == "gemini:gemini-2.5-flash"
    assert hermes.session_model("lokal") == "ollama:gemma3:12b"
    assert hermes.session_model("fremd") == ""
    assert hermes.session_model("leer") == ""
    assert hermes.session_model("gibtsnicht") == ""
