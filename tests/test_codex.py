"""ChatGPT über das Abo: Anmeldestatus, Anbieterliste, Anmeldung (server/codex.py)."""
import json
import time

from conftest import befehl_aus_skript
from server import codex, hermes, llm


def _home(tmp_path, monkeypatch, pool=None):
    home = tmp_path / "hermes"
    home.mkdir(exist_ok=True)
    monkeypatch.setattr(hermes, "hermes_home", lambda: str(home))
    monkeypatch.setattr(llm, "CONFIG_FILE", tmp_path / "llm.json")
    if pool is not None:
        (home / "auth.json").write_text(json.dumps(
            {"version": 1, "providers": [], "credential_pool": pool}), encoding="utf-8")
    return home


def test_angemeldet_heisst_eingerichtet(tmp_path, monkeypatch):
    _home(tmp_path, monkeypatch, pool={"gemini": [{"id": "x"}]})
    assert not codex.logged_in()
    assert not llm.is_configured("openai-codex")

    _home(tmp_path, monkeypatch, pool={"openai-codex": [{"id": "x"}]})
    assert codex.logged_in()
    assert llm.is_configured("openai-codex")
    # Abgeschaltet bleibt der Zugang gespeichert, der Anbieter ist aber aus.
    llm.save_provider("openai-codex", enabled=False)
    assert not llm.is_configured("openai-codex")


def test_ohne_hermes_ersatzliste(tmp_path, monkeypatch):
    _home(tmp_path, monkeypatch, pool={"openai-codex": [{"id": "x"}]})
    monkeypatch.setattr(llm, "_mdev_registry", lambda force=False: {})
    codex._models_cache.update(t=0.0, models=[], error="")
    entry = next(p for p in llm.public_providers() if p["id"] == "openai-codex")
    assert entry["login"] and entry["key_set"] and entry["configured"]
    # Keine Hermes-Umgebung im tmp-Ordner: Ersatzliste, alle werkzeugfähig.
    assert entry["models"] == llm.PROVIDERS["openai-codex"]["fallback_models"]
    assert set(entry["tools"].values()) == {True}
    assert "Hermes-Umgebung" in entry["error"]


def test_modell_wert_geht_an_hermes():
    assert llm.split_model("openai-codex:gpt-6.2-sol") == ("openai-codex", "gpt-6.2-sol")


FAKE_LOGIN = r'''
import json, os, sys
assert sys.argv[1:4] == ["auth", "add", "openai-codex"], sys.argv
print("Signing in to OpenAI Codex...")
print("  1. Open this URL in your browser:")
print("     \033[94mhttps://auth.openai.com/codex/device\033[0m\n")
print("  2. Enter this code:")
print("     \033[94mABCD-1234\033[0m\n", flush=True)
home = os.environ["HERMES_HOME"]
json.dump({"credential_pool": {"openai-codex": [{"id": "neu"}]}},
          open(os.path.join(home, "auth.json"), "w"))
print('Added openai-codex OAuth credential #1: "ChatGPT (CONSTRUCT)"')
'''


def test_anmeldung_liest_link_und_code(tmp_path, monkeypatch):
    _home(tmp_path, monkeypatch, pool={})
    skript = tmp_path / "fake_hermes.py"
    skript.write_text(FAKE_LOGIN, encoding="utf-8")
    (tmp_path / "bin").mkdir()
    exe = befehl_aus_skript(tmp_path / "bin", skript, "hermes")
    monkeypatch.setattr(hermes, "hermes_bin", lambda: str(exe))

    assert codex.login_start()["ok"]
    for _ in range(100):
        if codex.login_state()["done"]:
            break
        time.sleep(0.05)
    st = codex.login_state()
    assert st["ok"] and st["logged_in"], st
    assert st["url"] == "https://auth.openai.com/codex/device"
    assert st["code"] == "ABCD-1234"


def test_kontingent_nach_fensterlaenge():
    # Wortgleich aus einer echten Antwort (Plus, 13.12.2026).
    d = {"plan": "Plus", "rate_limit": {
        "allowed": True, "limit_reached": False,
        "primary_window": {"used_percent": 1, "limit_window_seconds": 18000, "reset_at": 1797195534},
        "secondary_window": {"used_percent": 0, "limit_window_seconds": 604800, "reset_at": 1797782334}}}
    u = codex.usage_from_payload(d)
    assert u["subscription"] == "Plus" and u["limit_hit"] == 0
    assert u["five_hour"] == {"percent": 1.0, "resets_at": "2026-12-13T20:58:54+00:00"}
    assert u["seven_day"]["percent"] == 0.0

    # Nur das Wochenlimit, und das ist voll: steht in primary_window.
    u = codex.usage_from_payload({"rate_limit": {"limit_reached": True, "primary_window": {
        "used_percent": 100, "limit_window_seconds": 604800, "reset_at": 1797782334}}})
    assert u["five_hour"]["percent"] is None
    assert u["seven_day"]["percent"] == 100.0
    assert u["limit_hit"] == 1797782334


def test_logout_verwirft_kontingent(tmp_path, monkeypatch):
    from subprocess import CompletedProcess
    _home(tmp_path, monkeypatch, pool={})
    monkeypatch.setattr(codex, "_usage_cache", dict(t=time.time(), data={"available": True},
                                                   pause_bis=0, reason=""))
    monkeypatch.setattr(hermes, "hermes_bin", lambda: "hermes")
    monkeypatch.setattr(hermes, "child_env", lambda: {})
    monkeypatch.setattr(codex.subprocess, "run", lambda *a, **kw: CompletedProcess([], 0))
    assert codex.logout()["ok"]
    assert not codex.usage()["available"]


def test_kontingent_ohne_anmeldung(tmp_path, monkeypatch):
    _home(tmp_path, monkeypatch, pool={})
    codex._usage_cache.update(t=0.0, data=None, pause_bis=0.0)
    assert codex.usage() == {"available": False, "reason": "nicht angemeldet", "limit_hit": 0}
