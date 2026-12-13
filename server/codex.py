"""
ChatGPT über das Abo (Plus/Pro) statt über einen API-Key.

Ein ChatGPT-Abo ist kein API-Zugang: platform.openai.com rechnet getrennt
nach Tokens ab. Hermes kann sich aber wie OpenAIs Codex-App mit dem
ChatGPT-Konto anmelden (Anbieter "openai-codex") und nutzt dann das
Kontingent des Abos. CONSTRUCT reicht dafür nur "openai-codex:<modell>" an
Hermes durch; Anmeldung und Token-Erneuerung bleiben ganz bei Hermes.

Hier liegt, was CONSTRUCT dafür selbst wissen muss: ob angemeldet ist,
welche Modelle das Konto hat, und der Anmeldevorgang auf Knopfdruck.
"""
import json
import re
import subprocess
import threading
import time
from pathlib import Path

from server import hermes as hermesmod

PID = "openai-codex"

_CACHE_TTL = 300
_models_cache = {"t": 0.0, "models": [], "error": ""}

# Fragt Hermes nach den Modellen des angemeldeten Kontos. Die Liste ist pro
# Konto verschieden (manche Modelle gibt es nur in höheren Abos), und nur
# Hermes hat das Token dafür. Das sind Hermes-Interna: bricht ein Update sie,
# greift die Ersatzliste in llm.PROVIDERS, und der Chat selbst läuft trotzdem über ACP.
_LIST_SCRIPT = """
import json, sys
sys.path.insert(0, sys.argv[1])
from hermes_cli.auth_codex import resolve_codex_catalog_credentials
from hermes_cli.codex_models import get_codex_model_ids
token, base = resolve_codex_catalog_credentials()
print(json.dumps(list(get_codex_model_ids(access_token=token, base_url=base))))
"""


def _agent_dir() -> Path:
    return Path(hermesmod.hermes_home()) / "hermes-agent"


def _agent_python() -> str:
    """Python aus Hermes' eigener Umgebung ("" = nicht gefunden)."""
    venv = _agent_dir() / "venv"
    for p in (venv / "bin" / "python", venv / "Scripts" / "python.exe"):
        if p.is_file():
            return str(p)
    return ""


def logged_in() -> bool:
    """Hat Hermes einen ChatGPT-Zugang gespeichert?

    Liest Hermes' auth.json statt `hermes auth status` aufzurufen: die
    Anbieterliste wird bei jedem Öffnen des 🧠-Menüs gebaut, und ein
    Unterprozess kostet jedes Mal eine Sekunde.
    """
    try:
        d = json.loads((Path(hermesmod.hermes_home()) / "auth.json").read_text(encoding="utf-8"))
    except Exception:
        return False
    pool = (d.get("credential_pool") or {}).get(PID)
    if isinstance(pool, list) and pool:
        return True
    prov = d.get("providers")
    return isinstance(prov, dict) and bool(prov.get(PID))


def list_models(force=False):
    """(models, error) für das angemeldete Konto, 5 min gecacht."""
    now = time.time()
    c = _models_cache
    if not force and c["models"] and now - c["t"] < _CACHE_TTL:
        return c["models"], c["error"]
    py = _agent_python()
    models, err = [], ""
    if not py:
        err = "Hermes-Umgebung nicht gefunden"
    else:
        try:
            r = subprocess.run([py, "-I", "-c", _LIST_SCRIPT, str(_agent_dir())],
                               capture_output=True, text=True, timeout=30,
                               env=hermesmod.child_env(), cwd=str(_agent_dir()))
            last = (r.stdout.strip().splitlines() or [""])[-1]
            data = json.loads(last) if last.startswith("[") else []
            models = [m for m in data if isinstance(m, str) and m]
            if not models:
                err = "Modellliste vom Konto leer"
        except Exception as e:
            err = f"Modellliste nicht abrufbar ({type(e).__name__})"
    c.update(t=now, models=models, error=err)
    return models, err


# ---------- Anmelden auf Knopfdruck ----------
# Gerätecode statt Browser-Weiterleitung: die Weiterleitung landet auf
# localhost:1455 des Rechners, auf dem CONSTRUCT läuft. Am Heimserver oder
# vom Handy aus wäre das ein anderer Rechner als der mit dem Browser. Den
# Code kann man in jedem Browser eintippen.
_LOGIN = {"running": False, "done": True, "ok": False, "url": "", "code": "",
          "error": "", "t": 0.0}
_LOGIN_LOCK = threading.Lock()
_ANSI = re.compile(r"\x1b\[[0-9;]*m")
_proc = {"p": None}


def login_state() -> dict:
    st = dict(_LOGIN)
    st["logged_in"] = logged_in()
    return st


def login_start() -> dict:
    if not hermesmod.hermes_bin():
        return {"ok": False, "error": "Hermes ist nicht installiert."}
    with _LOGIN_LOCK:
        if _LOGIN["running"]:
            return {"ok": True, "already": True}
        _LOGIN.update(running=True, done=False, ok=False, url="", code="", error="",
                      t=time.time())

    def worker():
        lines = []
        try:
            p = subprocess.Popen(
                [hermesmod.hermes_bin(), "auth", "add", PID, "--type", "oauth",
                 "--no-browser", "--label", "ChatGPT (CONSTRUCT)"],
                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                text=True, env=hermesmod.child_env())
            _proc["p"] = p
            want = ""
            for raw in p.stdout:
                line = _ANSI.sub("", raw).strip()
                if not line:
                    continue
                lines.append(line)
                # Ausgabe von Hermes: "1. Open this URL …" / "2. Enter this code:",
                # Wert jeweils in der nächsten Zeile.
                if "Open this URL" in line:
                    want = "url"
                elif "Enter this code" in line:
                    want = "code"
                elif want == "url" and line.startswith("http"):
                    _LOGIN["url"], want = line, ""
                elif want == "code":
                    _LOGIN["code"], want = line, ""
            p.wait()
            _models_cache["t"] = 0.0
            if p.returncode == 0 and logged_in():
                _reset_usage()
                _LOGIN["ok"] = True
            else:
                _LOGIN["error"] = (lines[-1] if lines else "") or f"Code {p.returncode}"
        except Exception as e:
            _LOGIN["error"] = f"{type(e).__name__}: {e}"
        finally:
            _proc["p"] = None
            _LOGIN.update(running=False, done=True)

    threading.Thread(target=worker, daemon=True).start()
    return {"ok": True}


def login_cancel() -> dict:
    p = _proc["p"]
    if p and p.poll() is None:
        p.terminate()
    return {"ok": True}


def logout() -> dict:
    """Zugang bei Hermes entfernen (das Abo selbst bleibt natürlich)."""
    if not hermesmod.hermes_bin():
        return {"ok": False, "error": "Hermes ist nicht installiert."}
    r = subprocess.run([hermesmod.hermes_bin(), "auth", "logout", PID],
                       capture_output=True, text=True, timeout=30,
                       env=hermesmod.child_env(), stdin=subprocess.DEVNULL)
    _models_cache.update(t=0.0, models=[])
    _reset_usage()
    return {"ok": r.returncode == 0 and not logged_in(),
            "error": "" if r.returncode == 0 else (r.stdout + r.stderr).strip()[-300:]}


# ---------- Kontingent (5h-Fenster + Woche), fürs HUD oben ----------
# Dieselbe Abfrage wie `/usage` in Hermes. Die erneuernde Fassung (nicht
# read_only): CONSTRUCTs Hermes ist der Besitzer dieses Zugangs, und nach ein
# paar Stunden ohne ChatGPT-Chat wäre das Token sonst abgelaufen.
_USAGE_SCRIPT = """
import json, sys
sys.path.insert(0, sys.argv[1])
from agent.account_usage import _fetch_codex_account_usage
s = _fetch_codex_account_usage()
print(json.dumps(None if s is None else {"plan": s.plan, "rate_limit": (s.raw or {}).get("rate_limit")}))
"""
_WINDOWS = {18000: "five_hour", 604800: "seven_day"}
_usage_cache = {"t": 0.0, "data": None, "pause_bis": 0.0, "reason": ""}


def _reset_usage():
    # Neue Instanz: ein noch laufender Abruf darf nur den alten Cache befüllen.
    global _usage_cache
    _usage_cache = {"t": 0.0, "data": None, "pause_bis": 0.0, "reason": ""}


def _iso(ts):
    from datetime import datetime, timezone
    return datetime.fromtimestamp(ts, timezone.utc).isoformat() if ts else None


def usage_from_payload(d: dict) -> dict:
    """Antwort von OpenAIs Usage-API in die Form von /api/usage bringen."""
    rl = d.get("rate_limit") or {}
    out = {"available": True, "subscription": d.get("plan") or "",
           "five_hour": {"percent": None, "resets_at": None},
           "seven_day": {"percent": None, "resets_at": None}, "limit_hit": 0}
    # Nach Fensterlänge zuordnen, nicht nach Position: gibt es nur das
    # Wochenlimit, steht es in primary_window.
    for i, key in enumerate(("primary_window", "secondary_window")):
        w = rl.get(key)
        if not isinstance(w, dict) or w.get("used_percent") is None:
            continue
        name = _WINDOWS.get(w.get("limit_window_seconds")) or ("five_hour", "seven_day")[i]
        out[name] = {"percent": float(w["used_percent"]), "resets_at": _iso(w.get("reset_at"))}
        if rl.get("limit_reached") and float(w["used_percent"]) >= 100:
            out["limit_hit"] = max(out["limit_hit"], int(w.get("reset_at") or 0))
    return out


def usage() -> dict:
    """Kontingent des ChatGPT-Abos, höchstens eine Abfrage pro Minute."""
    c = _usage_cache
    now = time.time()
    if c["data"] and now - c["t"] < 60:
        return c["data"]
    if now < c["pause_bis"]:
        return {"available": False, "reason": c["reason"], "limit_hit": 0}
    if not logged_in():
        return {"available": False, "reason": "nicht angemeldet", "limit_hit": 0}
    py = _agent_python()
    reason = ""
    if not py:
        reason = "Hermes-Umgebung nicht gefunden"
    else:
        try:
            r = subprocess.run([py, "-I", "-c", _USAGE_SCRIPT, str(_agent_dir())],
                               capture_output=True, text=True, timeout=30,
                               env=hermesmod.child_env(), cwd=str(_agent_dir()))
            last = (r.stdout.strip().splitlines() or [""])[-1]
            d = json.loads(last) if last.startswith("{") else None
            if d:
                c.update(t=now, data=usage_from_payload(d))
                return c["data"]
            reason = (r.stderr.strip().splitlines() or ["keine Antwort"])[-1][:200]
        except Exception as e:
            reason = f"{type(e).__name__}: {e}"
    # Nach einem Fehler nicht bei jedem Abruf erneut anklopfen.
    c.update(pause_bis=now + 300, reason=reason)
    return {"available": False, "reason": reason, "limit_hit": 0}
