"""3D-Druck-Kachel (server/druck.py, routes/druck.py, druck.py).

forma selbst gibt es in der CI nicht: zwei kleine Stellvertreter-Skripte
antworten wie forma und forma-print (Aufbau der JSON-Ausgaben wie v0.4.5).
"""
import json
import sys
import textwrap

import pytest

from server import druck
from tests.conftest import befehl_aus_skript

FALSCH = textwrap.dedent('''
    import json, sys
    from pathlib import Path
    a = sys.argv[1:]
    prog = Path(sys.argv[0]).name
    def opt(n):
        return a[a.index(n) + 1] if n in a else None
    if a[:1] == ["--version"]:
        print(f"{prog} 0.0-test"); sys.exit(0)
    if a[:1] == ["profiles"]:
        print(json.dumps({"printers": [
            {"id": "bambu_p1s", "name": "Bambu Lab P1S", "tech": "fdm", "build_volume_mm": [256, 256, 256], "multi_material_slots": 16},
            {"id": "elegoo_centauri_carbon_2", "name": "Elegoo Centauri Carbon 2", "tech": "fdm", "build_volume_mm": [256, 256, 256], "multi_material_slots": 4}],
            "materials": [{"id": "PLA", "name": "PLA", "tech": "fdm", "density_g_cm3": 1.24}]}))
        sys.exit(0)
    if a[:1] == ["eval"]:
        quelle = Path(a[-1]).read_text()
        if "kaputt" in quelle:
            print(json.dumps({"ok": False, "error": "line 2: expected ')'"})); sys.exit(1)
        Path(opt("--out")).write_bytes(b"glTF")
        Path(opt("--render")).write_bytes(b"\\x89PNG")
        print(json.dumps({"ok": True, "warnings": [], "lint": {"findings": []}, "elapsed_ms": 3,
                          "text": "OK parts=1 unit=mm", "parts": {"teil": {"size": [10, 10, 10], "volume": 1000,
                          "watertight": True, "tris": 12, "components": 1}}}))
        sys.exit(0)
    if a[:1] == ["check"]:
        Path(opt("--heatmap")).write_bytes(b"\\x89PNG")
        issues = [{"check": "bridges", "severity": "Critical", "message": f"cantilever at z={z}.27 mm"} for z in range(30)]
        issues.append({"check": "overhangs", "severity": "Warning", "message": "moderate overhangs"})
        print(json.dumps({"printable": False, "printer_id": opt("--printer") or "bambu_p1s",
                          "material_id": opt("--material") or "PLA",
                          "checks": {"bridges": "fail", "overhangs": "fail", "watertight": "pass"},
                          "issues": issues, "face_severities": ["Ok"] * 5000,
                          "stats": {"size_mm": [10, 10, 10], "total_mass_g": 1.2, "total_time_min": 75},
                          "unit": {"source_unit": "mm", "inferred": False},
                          "input_warnings": ["part '_hilfe' lies inside 'teil' and is ignored"]}))
        sys.exit(0)
    if a[:1] == ["export"]:
        Path(opt("--out")).write_bytes(b"PK3MF")
        print(json.dumps({"ok": True}))
        sys.exit(0)
    sys.exit(2)
''')


@pytest.fixture
def ordner(tmp_path, monkeypatch):
    from server import config as cfg
    bins = tmp_path / "bin"
    bins.mkdir()
    skript = tmp_path / "falsch_forma.py"
    skript.write_text(FALSCH)
    befehl_aus_skript(bins, skript, "forma")
    befehl_aus_skript(bins, skript, "forma-print")
    monkeypatch.setenv("FORMA_BIN_DIR", str(bins))
    o = tmp_path / "druck"
    o.mkdir()
    (tmp_path / "settings.json").write_text(json.dumps(
        {"lang": "de", "tiles": {"druck": True}, "druck": {"ordner": str(o)}}))
    monkeypatch.setattr(cfg, "SETTINGS_FILE", tmp_path / "settings.json")
    return o


# ---------- Pfade ----------

@pytest.mark.parametrize("name", ["../x.forma", "/etc/x.forma", ".forma/a.forma", "a/../../b.forma",
                                  "teil.py", "", "a//b.forma", ".versteckt.forma"])
def test_pfad_weist_ab(ordner, name):
    with pytest.raises(druck.Fehler):
        druck.pfad(name)


def test_pfad_erlaubt_unterordner(ordner):
    assert druck.pfad("halter/teil.forma") == (ordner / "halter" / "teil.forma").resolve()
    # ohne Endung ist die .forma gemeint
    assert druck.pfad("halter/teil") == (ordner / "halter" / "teil.forma").resolve()


# ---------- Modelle ----------

def test_neu_liste_und_export_daneben(ordner):
    r = druck.neu("halter")
    assert r["name"] == "halter.forma"
    assert 'units("mm")' in (ordner / "halter.forma").read_text()
    with pytest.raises(druck.Fehler):
        druck.neu("halter")            # gibt es schon
    (ordner / "halter.3mf").write_bytes(b"x")     # Export der .forma: kein eigenes Modell
    (ordner / "fremd.stl").write_bytes(b"solid")
    (ordner / ".forma").mkdir()
    (ordner / ".forma" / "cache.glb").write_bytes(b"x")
    namen = {m["name"] for m in druck.modelle()}
    assert namen == {"halter.forma", "fremd.stl"}


def test_bauen_buendelt_und_merkt(ordner):
    druck.neu("teil")
    e = druck.bauen("teil.forma")
    assert e["fehler"] == ""
    assert e["druckbar"] is False
    # Centauri wird vorgezogen, wenn nichts eingestellt ist
    assert e["drucker"] == "elegoo_centauri_carbon_2"
    probleme = {g["pruefung"]: g for g in e["pruefung"]["probleme"]}
    # 30 Brücken-Meldungen, die sich nur in der Zahl unterscheiden: eine Zeile
    assert probleme["bridges"]["anzahl"] == 30 and len(probleme["bridges"]["meldungen"]) == 1
    assert probleme["bridges"]["stufe"] == "Critical"
    assert e["pruefung"]["probleme"][0]["pruefung"] == "bridges"     # schwerste zuerst
    assert e["pruefung"]["hinweise"] == ["part '_hilfe' lies inside 'teil' and is ignored"]
    gespeichert = druck.ergebnis("teil.forma")
    assert "face_severities" not in json.dumps(gespeichert)
    assert gespeichert["dateien"] == {"modell": True, "vorschau": True, "heatmap": True}
    m = druck.modelle()[0]
    assert m["druckbar"] is False and not m["veraltet"] and not m["fehler"]


def test_bauen_fehler_bleibt_lesbar(ordner):
    druck.speichern("kaputt.forma", "kaputt(\n", neu=True)
    e = druck.bauen("kaputt.forma")
    assert "expected" in e["fehler"]
    assert e["pruefung"] is None
    assert druck.modelle()[0]["fehler"] is True


def test_export_und_anhang(ordner):
    druck.neu("teil")
    r = druck.exportieren("teil.forma", "3mf")
    assert r["name"] == "teil.3mf" and (ordner / "teil.3mf").read_bytes() == b"PK3MF"
    with pytest.raises(druck.Fehler):
        druck.exportieren("teil.forma", "exe")
    assert "teil.forma" in druck.chat_anhang("teil.forma")
    assert druck.chat_anhang("../x.forma") == ""


def test_ohne_programme(ordner, monkeypatch):
    monkeypatch.setattr(druck, "programm", lambda name: None)
    druck.neu("teil")
    st = druck.status()
    assert st["forma"] is False and st["profile"] == {"drucker": [], "materialien": []}
    with pytest.raises(druck.Fehler):
        druck.bauen("teil.forma")


# ---------- API ----------

def test_api_aus_wenn_kachel_aus(client, ordner):
    s = json.loads(druck.cfg.SETTINGS_FILE.read_text())
    s["tiles"]["druck"] = False
    druck.cfg.SETTINGS_FILE.write_text(json.dumps(s))
    assert client.get("/api/druck/status").status_code == 404


def test_api_ablauf(client, ordner):
    assert client.post("/api/druck/neu", json={"name": "box"}).json()["name"] == "box.forma"
    r = client.put("/api/druck/modell", json={"name": "box.forma", "text": 'units("mm")\nb = box(5,5,5)\n'})
    assert r.status_code == 200, r.text
    assert client.get("/api/druck/modell", params={"name": "box.forma"}).json()["text"].startswith("units")
    assert client.put("/api/druck/modell", json={"name": "box.stl", "text": "x"}).status_code == 400
    e = client.post("/api/druck/bauen", json={"name": "box.forma", "drucker": "bambu_p1s"}).json()
    assert e["drucker"] == "bambu_p1s" and e["pruefung"]["drucker"] == "bambu_p1s"
    f = client.get("/api/druck/datei", params={"name": "box.forma", "art": "modell"})
    assert f.status_code == 200 and f.content == b"glTF"
    assert client.get("/api/druck/datei", params={"name": "box.forma", "art": "geheim"}).status_code == 400
    assert client.get("/api/druck/datei", params={"name": "../x.forma", "art": "modell"}).status_code == 400
    assert client.get("/api/druck/modell", params={"name": "fehlt.forma"}).status_code == 404
    st = client.get("/api/druck/status").json()
    assert st["forma_print"] is True and st["version"].endswith("0.0-test")
    assert [p["id"] for p in st["profile"]["drucker"]] == ["bambu_p1s", "elegoo_centauri_carbon_2"]


def test_anleitung_nur_mit_kachel(ordner):
    from server import core
    assert "3D-Druck" in core.anleitungen_text(bilder=False)
    s = json.loads(druck.cfg.SETTINGS_FILE.read_text())
    s["tiles"]["druck"] = False
    druck.cfg.SETTINGS_FILE.write_text(json.dumps(s))
    assert "3D-Druck" not in core.anleitungen_text(bilder=False)


def test_einstellungen_bereinigt(ordner):
    from server import config as cfg
    cfg.SETTINGS_FILE.write_text(json.dumps({"druck": {"ordner": "  /x  ", "drucker": 5, "fremd": 1}}))
    d = cfg.load_settings()["druck"]
    assert d == {"ordner": "/x", "drucker": "5", "material": ""}


def test_cli_bau(ordner, capsys, monkeypatch):
    import druck as cli
    monkeypatch.setattr(cli, "UPLOAD_DIR", ordner.parent / "uploads")   # nicht in die echte Ablage
    druck.neu("teil")
    monkeypatch.setattr(sys, "argv", ["druck.py", "bau", "teil.forma"])
    assert cli.main() == 2          # gebaut, aber nicht druckbar
    out = capsys.readouterr().out
    assert "NICHT DRUCKBAR" in out and "Brücken" in out
    assert "](/uploads/" in out
