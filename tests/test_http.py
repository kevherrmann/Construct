"""HTTP-Ebene: Routen, Auslieferung der Oberfläche, Passwortschutz."""
import json

from starlette.websockets import WebSocketDisconnect

from server import core
from server import stt as sttmod
from server.gemini import GeminiError


def test_version(client):
    r = client.get("/api/version")
    assert r.status_code == 200
    assert r.json()["version"]


def test_oberflaeche_und_direktlinks(client):
    for path in ("/", "/chat", "/calendar", "/mail/accounts", "/settings"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert "window.CONSTRUCT={" in r.text  # Startdaten eingesetzt
        assert r.headers["cache-control"].startswith("no-store")


def test_unbekannte_pfade_ehrlich_404(client):
    assert client.get("/gibtsnicht").status_code == 404
    assert client.get("/api/gibtsnicht").status_code == 404


def test_next_leitet_um(client):
    r = client.get("/next/calendar", follow_redirects=False)
    assert r.status_code == 301
    assert r.headers["location"] == "/calendar"


def test_api_routen_werden_nicht_von_direktlinks_verschluckt(client):
    # /{view}/{rest} steht zuletzt — /api/... muss vorher greifen.
    r = client.get("/api/settings")
    assert r.status_code == 200
    assert "theme" in r.json()


def test_passwortschutz(client, monkeypatch):
    monkeypatch.setattr(core, "AUTH_PASS", "geheim")
    assert client.get("/api/version").status_code == 401
    ok = client.get("/api/version", auth=(core.AUTH_USER, "geheim"))
    assert ok.status_code == 200
    assert client.get("/api/version", auth=(core.AUTH_USER, "falsch")).status_code == 401


def _ws_abgelehnt(client, **kw):
    try:
        with client.websocket_connect("/api/stt/live", **kw):
            return False
    except WebSocketDisconnect as e:
        return e.code == 1008


def test_spracheingabe_nur_von_hier_und_mit_passwort(client, monkeypatch):
    # WebSockets laufen an der HTTP-Middleware vorbei — die Route prüft selbst.
    assert _ws_abgelehnt(client, headers={"origin": "https://fremde-seite.example"})
    monkeypatch.setattr(core, "AUTH_PASS", "geheim")
    assert _ws_abgelehnt(client, headers={"origin": "http://127.0.0.1:8765"})


def test_spracheingabe_ohne_key_meldet_sich_verstaendlich(client, monkeypatch):
    def kein_key():
        raise GeminiError("Kein Gemini-Key hinterlegt")
    monkeypatch.setattr(sttmod, "api_key", kein_key)
    with client.websocket_connect("/api/stt/live",
                                  headers={"origin": "http://localhost:5173", "host": "127.0.0.1:8765"}) as ws:
        assert ws.receive_json() == {"error": "Kein Gemini-Key hinterlegt"}


def test_ordnerbaum_klappt_nur_sammelordner_auf(client, tmp_path, monkeypatch):
    from server.routes import files
    (tmp_path / "Firma" / "kunden" / "shop" / "src").mkdir(parents=True)
    (tmp_path / "Firma" / "kunden" / "shop" / "package.json").write_text("{}")
    (tmp_path / "Firma" / "app" / "lib").mkdir(parents=True)
    (tmp_path / "Firma" / "app" / ".git").mkdir()
    (tmp_path / "Firma" / "node_modules").mkdir()
    (tmp_path / ".versteckt").mkdir()
    monkeypatch.setattr(files, "WORKSPACE", str(tmp_path))

    tree = client.get("/api/folders/tree").json()
    firma, = tree["children"]
    assert firma["name"] == "Firma" and not firma["project"]
    app, kunden = firma["children"]  # node_modules fehlt
    assert app["project"] and app["children"] == []  # lib/ nicht aufgeklappt
    shop, = kunden["children"]
    assert shop["project"] and shop["children"] == []

    flat = client.get("/api/folders").json()
    assert flat[0] == str(tmp_path)
    assert str(tmp_path / "Firma" / "kunden" / "shop") in flat


def test_skill_route_liefert_nur_skill_dateien(client, tmp_path, monkeypatch):
    """Früher ging jede Datei unter dem Workspace durch, auch .env und Konten."""
    from server.routes import files
    proj = tmp_path / "shop"
    (proj / ".claude" / "skills" / "deploy").mkdir(parents=True)
    (proj / ".claude" / "skills" / "deploy" / "SKILL.md").write_text("---\nname: deploy\n---\nSchritte")
    (proj / "skills").mkdir()
    (proj / "skills" / "rechne.py").write_text("print(1)")
    (proj / ".env").write_text("GEHEIM=1")
    (proj / ".mail-accounts.json").write_text("{}")
    (proj / "SKILL.md").write_text("liegt in keinem skills-Ordner")
    monkeypatch.setattr(files, "WORKSPACE", str(tmp_path))
    monkeypatch.setattr(files, "GLOBAL_SKILLS_DIR", tmp_path / "global")

    def hole(pfad):
        return client.get("/api/skill", params={"path": str(pfad)})

    assert "Schritte" in hole(proj / ".claude" / "skills" / "deploy" / "SKILL.md").json()["content"]
    assert hole(proj / "skills" / "rechne.py").json()["content"] == "print(1)"
    for tabu in (proj / ".env", proj / ".mail-accounts.json", proj / "SKILL.md",
                 proj / ".claude" / "skills" / "deploy" / ".." / ".." / ".." / ".env"):
        assert hole(tabu).status_code == 403, tabu


def test_eigene_figur_im_startpaket(client, tmp_path, monkeypatch):
    from server.routes import ui
    monkeypatch.setattr(ui, "FIGUR_DIR", tmp_path / "figur")
    assert '"figur": []' in client.get("/").text  # ohne Ordner: Cody
    (tmp_path / "figur" / "video").mkdir(parents=True)
    (tmp_path / "figur" / "idle.webp").write_bytes(b"x")
    (tmp_path / "figur" / "video" / "idle.mp4").write_bytes(b"x")
    assert '"figur": ["idle.webp", "video/idle.mp4"]' in client.get("/").text


def test_limits_aus_dem_stream_wenn_die_usage_api_drosselt(client, monkeypatch):
    # Die Usage-API drosselt schnell (429) und lässt das setup-token gar nicht
    # rein. Dann gelten die Zahlen, die claude nach jeder Antwort mitschickt.
    import time
    import urllib.error
    from server.routes import auth
    aufrufe = []

    def drosselt(req, timeout=0):
        aufrufe.append(req)
        raise urllib.error.HTTPError(req.full_url, 429, "Too Many Requests", {"Retry-After": "30"}, None)

    monkeypatch.setattr(auth.urllib.request, "urlopen", drosselt)
    monkeypatch.setattr(auth, "_usage_token", lambda: "tok")
    monkeypatch.setattr(auth, "USAGE_CACHE", {"t": 0.0, "data": None, "pause_bis": 0.0, "reason": ""})
    for k in ("t", "five_hour", "seven_day"):
        monkeypatch.setitem(core.STREAM_USAGE, k, None if k != "t" else 0.0)

    r = client.get("/api/usage").json()
    assert r["available"] is False and "429" in r["reason"]

    bald = int(time.time()) + 3600
    core.note_rate_limit({"type": "rate_limit_event", "rate_limit_info": {"unifiedWindows": {
        "five_hour": {"utilization": 0.4, "resetsAt": bald},
        "seven_day": {"utilization": 0.9, "resetsAt": int(time.time()) - 10}}}})
    r = client.get("/api/usage").json()
    assert r["available"] is True
    assert round(r["five_hour"]["percent"]) == 40 and r["five_hour"]["resets_at"].startswith("20")
    # Woche ist seit der Meldung neu angefangen.
    assert r["seven_day"] == {"percent": 0, "resets_at": None}
    # Nach dem 429 wird nicht bei jedem Poll erneut angeklopft.
    assert len(aufrufe) == 1


# ---------- Login erneuern: nie über eine neuere Fassung schreiben ----------
class _Antwort:
    def __init__(self, daten):
        self.daten = daten

    def __enter__(self):
        import io
        return io.BytesIO(json.dumps(self.daten).encode())

    def __exit__(self, *_):
        return False


def _cred(tmp_path, monkeypatch, vor_der_antwort=None):
    from server.routes import auth
    f = tmp_path / ".credentials.json"
    f.write_text(json.dumps({"claudeAiOauth": {"accessToken": "a1", "refreshToken": "r1", "expiresAt": 1},
                             "anderes": "bleibt"}), encoding="utf-8")
    monkeypatch.setattr(auth, "CRED_FILE", f)

    def urlopen(req, timeout=0):
        assert json.loads(req.data)["refresh_token"] == "r1"
        if vor_der_antwort:
            vor_der_antwort(f)
        return _Antwort({"access_token": "a2", "refresh_token": "r2", "expires_in": 3600})

    monkeypatch.setattr(auth.urllib.request, "urlopen", urlopen)
    return auth, f


def test_login_erneuern_schreibt_die_neuen_tokens(tmp_path, monkeypatch):
    auth, f = _cred(tmp_path, monkeypatch)
    assert auth._refresh_credentials()["accessToken"] == "a2"
    d = json.loads(f.read_text(encoding="utf-8"))
    assert d["claudeAiOauth"]["refreshToken"] == "r2" and d["anderes"] == "bleibt"


def test_login_erneuern_laesst_die_fassung_von_claude_stehen(tmp_path, monkeypatch):
    # claude hat während unserer Anfrage selbst erneuert und geschrieben.
    def claude_war_schneller(f):
        f.write_text(json.dumps({"claudeAiOauth": {"accessToken": "c9", "refreshToken": "rc", "expiresAt": 9}}),
                     encoding="utf-8")

    auth, f = _cred(tmp_path, monkeypatch, claude_war_schneller)
    assert auth._refresh_credentials()["accessToken"] == "c9"
    assert json.loads(f.read_text(encoding="utf-8"))["claudeAiOauth"]["refreshToken"] == "rc"
