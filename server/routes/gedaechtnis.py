"""API: Kachel Gedächtnis. Die Notizen des Assistenten als Graph, nur zum Ansehen.

Quellen:
- ~/.claude/projects/<ordner>/memory/*.md: Claude Codes Gedächtnis je Projekt,
  MEMORY.md ist dort das Inhaltsverzeichnis.
- SOUL.md und USER.md im CONSTRUCT-Ordner: wer der Assistent ist, was er über
  den Nutzer weiß.

Verbindungen: [[name]] (Dateiname ohne .md oder name: im Kopf der Notiz) und
Markdown-Links auf .md-Dateien (so verweist MEMORY.md auf jede Notiz). Was sich
nicht auflösen lässt, fällt weg. Geschrieben wird hier nichts.
"""
import os
import re
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException

from server import config as cfg
from server.core import BASE_DIR, PROJECTS_DIR, WORKSPACE

NOTIZ_MAX = 200 * 1024
WIKI = re.compile(r"\[\[([^\]|#\n]+)")
MDLINK = re.compile(r"\]\(<?([^)>\s]+\.md)>?\)")
KOPF = re.compile(r"^---\r?\n(.*?)\r?\n---\r?\n?", re.S)


def _kachel_an():
    if cfg.load_settings()["tiles"].get("gedaechtnis") is False:
        raise HTTPException(status_code=404,
                            detail=cfg.L("Das Gedächtnis ist abgeschaltet", "Memory is switched off"))


router = APIRouter(prefix="/api/gedaechtnis", dependencies=[Depends(_kachel_an)])


def _kodiert(p: str) -> str:
    """So benennt Claude Code den Ordner eines Projekts: alles außer Buchstaben und Ziffern wird -."""
    return re.sub(r"[^A-Za-z0-9]", "-", p)


def _projekt(ordner: str) -> str:
    """Lesbarer Projektname aus dem kodierten Ordnernamen."""
    ws, home = _kodiert(WORKSPACE), _kodiert(str(Path.home()))
    if ordner == ws:
        return cfg.L("Allgemein", "General")
    if ordner == home:
        return cfg.L("Zuhause", "Home")
    for p in (ws, home):
        if ordner.startswith(p + "-"):
            return ordner[len(p) + 1:]
    return ordner.strip("-") or ordner


def _kopf(text: str) -> tuple[dict, str]:
    """YAML-Kopf flach lesen (name, description, type, auch unter metadata:)."""
    m = KOPF.match(text)
    if not m:
        return {}, text
    werte = {}
    for zeile in m.group(1).splitlines():
        km = re.match(r"^\s*([A-Za-z_]+):\s*(.*)$", zeile)
        if km and km.group(2).strip():
            werte.setdefault(km.group(1), km.group(2).strip().strip("\"'"))
    return werte, text[m.end():]


def _titel(datei: str, kopf: dict) -> str:
    if datei in ("MEMORY.md", "SOUL.md", "USER.md"):
        return datei[:-3]
    return kopf.get("name") or datei[:-3]


def _quellen():
    """(id, Projekt, Pfad) aller Notizen; die id ist stabil und verrät keinen Pfad."""
    ich = cfg.L("Ich", "Me")
    for datei in ("SOUL.md", "USER.md"):
        p = BASE_DIR / datei
        if p.is_file():
            yield f"ich/{datei}", ich, p
    if not PROJECTS_DIR.is_dir():
        return
    for ordner in sorted(os.listdir(PROJECTS_DIR), key=str.lower):
        mem = PROJECTS_DIR / ordner / "memory"
        if not mem.is_dir():
            continue
        for f in sorted(mem.glob("*.md"), key=lambda x: x.name.lower()):
            if f.is_file():
                yield f"{ordner}/{f.name}", _projekt(ordner), f


def _lesen(p: Path) -> str:
    try:
        with open(p, encoding="utf-8", errors="replace") as fh:
            return fh.read(NOTIZ_MAX)
    except OSError:
        return ""


def graph() -> dict:
    knoten, roh, pfad_zu_id = [], {}, {}
    for nid, proj, p in _quellen():
        text = _lesen(p)
        kopf, rumpf = _kopf(text)
        try:
            geaendert = int(p.stat().st_mtime)
        except OSError:
            geaendert = 0
        knoten.append({
            "id": nid,
            "titel": _titel(p.name, kopf),
            "beschreibung": kopf.get("description", "")[:240],
            "art": "index" if p.name == "MEMORY.md" else kopf.get("type", ""),
            "projekt": proj,
            "geaendert": geaendert,
        })
        roh[nid] = (p, rumpf)
        pfad_zu_id[os.path.realpath(p)] = nid

    # Namen auflösen: erst im eigenen Ordner, dann überall.
    lokal, ueberall = {}, {}
    for k in knoten:
        ordner, datei = k["id"].rsplit("/", 1)
        for name in {datei[:-3], k["titel"]}:
            lokal.setdefault((ordner, name.lower()), k["id"])
            ueberall.setdefault(name.lower(), k["id"])

    kanten = set()
    for nid, (p, rumpf) in roh.items():
        ordner = nid.rsplit("/", 1)[0]
        for name in WIKI.findall(rumpf):
            n = name.strip().lower()
            if n.endswith(".md"):
                n = n[:-3]
            ziel = lokal.get((ordner, n)) or ueberall.get(n)
            if ziel and ziel != nid:
                kanten.add((nid, ziel))
        for link in MDLINK.findall(rumpf):
            if "://" in link:
                continue
            ziel = pfad_zu_id.get(os.path.realpath(p.parent / link))
            if ziel and ziel != nid:
                kanten.add((nid, ziel))
    return {"knoten": knoten, "kanten": [{"von": a, "zu": b} for a, b in sorted(kanten)]}


@router.get("")
def gedaechtnis():
    return graph()


@router.get("/notiz")
def notiz(id: str):
    # Nur ids, die der Graph selbst kennt: so kommt kein Pfad von außen herein.
    for nid, proj, p in _quellen():
        if nid == id:
            kopf, rumpf = _kopf(_lesen(p))
            return {"id": nid, "projekt": proj, "kopf": kopf, "text": rumpf, "pfad": str(p)}
    raise HTTPException(status_code=404, detail=cfg.L("Gibt es nicht.", "Does not exist."))
