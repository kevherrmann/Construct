"""Kachel Gedächtnis (server/routes/gedaechtnis.py): Notizen und Verknüpfungen."""
import pytest

from server import config as cfg
from server.routes import gedaechtnis as g


@pytest.fixture
def ablage(tmp_path, monkeypatch):
    projekte = tmp_path / "claude" / "projects"
    ws = tmp_path / "projects"
    mem = projekte / g._kodiert(str(ws / "demo")) / "memory"
    mem.mkdir(parents=True)
    (mem / "MEMORY.md").write_text("- [Kaffee](kaffee.md) — trinkt er schwarz\n- [Weg](../../geheim.md)\n")
    (mem / "kaffee.md").write_text(
        "---\nname: kaffee-schwarz\ndescription: Kaffee ohne Milch\nmetadata:\n  type: user\n---\n"
        "Schwarz. Siehe [[server-zugang]] und [[firma: …]].\n")
    allg = projekte / g._kodiert(str(ws)) / "memory"
    allg.mkdir(parents=True)
    (allg / "server-zugang.md").write_text("---\nname: server-zugang\ntype: reference\n---\nssh\n")
    (projekte / "ohne-memory").mkdir()
    basis = tmp_path / "construct"
    basis.mkdir()
    (basis / "SOUL.md").write_text("# SOUL.md: Wer ich bin\n")
    monkeypatch.setattr(g, "PROJECTS_DIR", projekte)
    monkeypatch.setattr(g, "WORKSPACE", str(ws))
    monkeypatch.setattr(g, "BASE_DIR", basis)
    monkeypatch.setattr(cfg, "lang", lambda: "de")
    return mem


def test_knoten_und_kanten(ablage):
    d = g.graph()
    k = {x["id"]: x for x in d["knoten"]}
    demo = g._kodiert(str(ablage.parent.parent.parent.parent / "projects" / "demo"))
    assert k[f"{demo}/kaffee.md"]["titel"] == "kaffee-schwarz"
    assert k[f"{demo}/kaffee.md"]["art"] == "user"
    assert k[f"{demo}/kaffee.md"]["projekt"] == "demo"
    assert k[f"{demo}/MEMORY.md"]["art"] == "index"
    assert k["ich/SOUL.md"]["titel"] == "SOUL"
    allg = [x for x in d["knoten"] if x["projekt"] == "Allgemein"]
    assert [x["titel"] for x in allg] == ["server-zugang"]
    kanten = {(e["von"].split("/")[-1], e["zu"].split("/")[-1]) for e in d["kanten"]}
    # Markdown-Link aus MEMORY.md, [[name]] projektübergreifend; "firma: …" und
    # der Link nach draußen fallen weg.
    assert kanten == {("MEMORY.md", "kaffee.md"), ("kaffee.md", "server-zugang.md")}


def test_notiz_nur_bekannte_ids(ablage, client, monkeypatch):
    d = g.graph()
    nid = next(x["id"] for x in d["knoten"] if x["titel"] == "kaffee-schwarz")
    r = client.get("/api/gedaechtnis/notiz", params={"id": nid})
    assert r.status_code == 200
    assert r.json()["kopf"]["description"] == "Kaffee ohne Milch"
    assert r.json()["text"].startswith("Schwarz.")
    for boese in ("../../etc/passwd", f"{nid.split('/')[0]}/../geheim.md", "ich/../SOUL.md"):
        assert client.get("/api/gedaechtnis/notiz", params={"id": boese}).status_code == 404


def test_kachel_aus(ablage, client, monkeypatch):
    s = cfg.load_settings()
    s["tiles"]["gedaechtnis"] = False
    monkeypatch.setattr(cfg, "load_settings", lambda: s)
    assert client.get("/api/gedaechtnis").status_code == 404
