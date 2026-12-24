"""API: Session-Liste, Verlauf, Live-Tail, Umbenennen, Archiv, Löschen."""
import json
import subprocess
import sqlite3
from asyncio import to_thread
from pathlib import Path

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from server import hermes as hermesmod
from server import llm as llmmod
from server import uploads_gc

from server.core import PROJECTS_DIR, extract_text
from server.runs import RUNS
from server.sessions import (SID_RE, complete_offset, _fremde_firma, firma_sessions, mitschrift,
                             _parse_transcript_lines, _verborgen, delete_meta,
                             load_meta, ohne_meldung, update_meta)

router = APIRouter()


@router.get("/api/sessions")
def sessions():
    """Listet alle Claude-Code-Sessions (eine .jsonl-Datei = eine Session)
    plus die Sessions externer Modelle (llm_sessions/).

    Jeder Eintrag traegt ein Feld `agent`: leer bei Kevins eigenen Gespraechen,
    sonst der Name der Anwendung, die den Lauf gestartet hat (siehe
    FREMDE_MCP). Gefiltert wird nicht hier, sondern in der Oberflaeche — weg
    ist weg, und manchmal will man doch nachsehen, was die Firma getrieben hat.
    """
    out = []
    meta = load_meta()
    archived = set(meta.get("archived", []))
    names = meta.get("names", {})
    for s in llmmod.list_sessions() + hermesmod.list_sessions():
        s["title"] = names.get(s["id"]) or s["title"]
        s["renamed"] = s["id"] in names
        s["archived"] = s["id"] in archived
        out.append(s)
    if not PROJECTS_DIR.exists():
        return out
    firma_ids = firma_sessions()
    for f in PROJECTS_DIR.glob("*/*.jsonl"):
        try:
            stat = f.stat()
            title = None
            cwd = None
            firma = ""
            # Nur die ersten paar Zeilen lesen reicht für Titel + cwd (Performance!)
            with f.open(encoding="utf-8", errors="replace") as fh:
                for i, line in enumerate(fh):
                    if i > 60 or (title and cwd and firma):
                        break
                    try:
                        ev = json.loads(line)
                    except Exception:
                        continue
                    if not firma:
                        firma = _fremde_firma(ev)
                    if cwd is None and isinstance(ev.get("cwd"), str):
                        cwd = ev["cwd"]
                    if title is None and ev.get("type") == "user":
                        txt = ohne_meldung(extract_text(ev.get("message", {}).get("content")).strip())
                        # System-/Befehls-Wrapper überspringen
                        if txt and not txt.startswith("<") and not txt.startswith("Caveat"):
                            title = txt.replace("\n", " ")[:80]
            if _verborgen(cwd or ""):
                continue
            out.append({
                "id": f.stem,
                "project": f.parent.name,
                "cwd": cwd or "(unbekannt)",
                "title": names.get(f.stem) or title or "(ohne Titel)",
                "renamed": f.stem in names,
                "mtime": stat.st_mtime,
                "size": stat.st_size,
                "archived": f.stem in archived,
                "agent": firma or ("firma" if f.stem in firma_ids else ""),
            })
        except Exception:
            continue
    out.sort(key=lambda x: x["mtime"], reverse=True)
    return out


@router.get("/api/sessions/{project}/{sid}")
def session_detail(project: str, sid: str):
    if project == "llm":
        s = llmmod.load_session(sid)
        if not s:
            return JSONResponse({"error": "not found"}, status_code=404)
        return {"id": sid, "project": "llm", "offset": 0,
                "model": f"{s.get('provider', '')}:{s.get('model', '')}",
                "messages": llmmod.session_display(s)}
    if project == "hermes":
        # sid kommt mit Präfix aus der Liste; die Datenbank kennt es ohne.
        raw = sid[len("hermes-"):] if sid.startswith("hermes-") else sid
        data = _hermes_tail(raw, 0)
        if isinstance(data, JSONResponse):
            return data
        if not data["messages"]:
            return JSONResponse({"error": "not found"}, status_code=404)
        return {"id": "hermes-" + raw, "project": "hermes",
                "model": hermesmod.session_model(raw), **data}
    f = PROJECTS_DIR / project / f"{sid}.jsonl"
    if not f.exists():
        return JSONResponse({"error": "not found"}, status_code=404)
    # offset = bis hierhin gelesen -> Startpunkt für den Live-Tail der UI
    m = mitschrift(f)
    return {"id": sid, "project": project, "offset": m["offset"],
            "model": m["model"], "messages": m["messages"], "ctx": m["ctx"]}


def _hermes_tail(raw, offset):
    if not raw or len(raw) > 160 or not raw.replace('-', '').replace('_', '').isalnum():
        return JSONResponse({"error": "bad id"}, status_code=400)
    try:
        return hermesmod.session_tail(raw, offset)
    except sqlite3.Error:
        return JSONResponse({"error": "Hermes history unavailable"}, status_code=503)


@router.get("/api/session_tail/{sid}")
def session_tail(sid: str, offset: int = -1):
    """Live-Tail: alles NEUE in der Session-Datei seit `offset` (Byte-Position).
    So sieht die UI auch Sessions wachsen, die woanders laufen (Terminal etc.)."""
    if sid.startswith("hermes-"):
        return _hermes_tail(sid.removeprefix("hermes-"), offset)
    if sid.startswith("llm-"):
        # externe Sessions wachsen nur durch eigene Läufe -> nichts zu tailen
        return {"offset": 0, "messages": []}
    if not SID_RE.match(sid):
        return JSONResponse({"error": "bad id"}, status_code=400)
    f = next(iter(PROJECTS_DIR.glob(f"*/{sid}.jsonl")), None)
    if f is None:
        return JSONResponse({"error": "not found"}, status_code=404)
    with f.open("rb") as fh:
        if offset < 0 or offset > fh.seek(0, 2):
            return {"offset": complete_offset(fh), "messages": []}
        fh.seek(offset)
        data = fh.read()
        size = fh.tell()
    # halbe letzte Zeile (wird gerade geschrieben) NICHT konsumieren
    if not data.endswith(b"\n"):
        cut = data.rfind(b"\n") + 1
        data, size = data[:cut], offset + cut
    return {"offset": size, "messages": _parse_transcript_lines(data)}


def _git_aenderungen(cwd: str) -> dict:
    """Offene Änderungen im Arbeitsordner laut git (auch, was per Befehl
    statt per Schreibwerkzeug geändert wurde). Kein Repo: repo=False."""
    if not cwd or not Path(cwd).is_dir():
        return {"repo": False, "root": "", "dateien": []}
    try:
        root = subprocess.run(["git", "rev-parse", "--show-toplevel"], cwd=cwd, capture_output=True,
                              text=True, timeout=3)
        if root.returncode != 0:
            return {"repo": False, "root": "", "dateien": []}
        top = root.stdout.strip()
        st = subprocess.run(["git", "status", "--porcelain=v1", "-z", "--untracked-files=normal"], cwd=top,
                            capture_output=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        return {"repo": False, "root": "", "dateien": []}
    dateien = []
    teile = st.stdout.decode("utf-8", "replace").split("\0")
    i = 0
    while i < len(teile):
        e = teile[i]
        i += 1
        if len(e) < 4:
            continue
        code, pfad = e[:2], e[3:]
        if code[0] in "RC":   # Umbenennung: der alte Name folgt als eigener Eintrag
            i += 1
        dateien.append({"path": str(Path(top) / pfad), "status": code.strip() or "?"})
    return {"repo": True, "root": top, "dateien": dateien[:300]}


@router.get("/api/werkstatt/{sid}")
def session_werkstatt(sid: str):
    """Werkbank und Fernseher im Construct-Raum: geschriebene Dateien und
    Befehle der ganzen Session (nicht nur des sichtbaren Laufs) plus die
    offenen git-Änderungen im Arbeitsordner."""
    if not SID_RE.match(sid):
        return JSONResponse({"error": "bad id"}, status_code=400)
    f = next(iter(PROJECTS_DIR.glob(f"*/{sid}.jsonl")), None)
    if f is None:
        return JSONResponse({"error": "not found"}, status_code=404)
    w = mitschrift(f)["werkstatt"]
    w["git"] = _git_aenderungen(w["cwd"])
    return w


@router.post("/api/sessions/{sid}/archive")
async def session_archive(sid: str, req: Request):
    """Session aus-/einblenden (archivieren) — Datei bleibt erhalten."""
    body = await req.json()
    archived = bool(body.get("archived"))
    await to_thread(update_meta, sid, archived=archived)
    return {"id": sid, "archived": archived}


@router.post("/api/sessions/{sid}/rename")
async def session_rename(sid: str, req: Request):
    """Eigenen Namen vergeben (leer = zurück zum automatischen Titel)."""
    body = await req.json()
    name = (body.get("name") or "").strip()[:120]
    await to_thread(update_meta, sid, name=name)
    return {"id": sid, "name": name}


@router.delete("/api/sessions/{project}/{sid}")
def session_delete(project: str, sid: str):
    """Session-Datei endgültig löschen (mit Pfad-Schutz), ihre Anhänge gleich mit."""
    if project == "hermes" and not sid.startswith("hermes-"):
        sid = "hermes-" + sid
    if any(not r.done and r.session_id == sid for r in list(RUNS.values())):
        return JSONResponse({"error": "Diese Session läuft noch."}, status_code=409)
    if project == "llm":
        s = llmmod.load_session(sid)
        attached = uploads_gc.names_in(json.dumps(s)) if s else set()
        if not llmmod.delete_session(sid):
            return JSONResponse({"error": "not found"}, status_code=404)
    elif project == "hermes":
        raw = sid[len("hermes-"):] if sid.startswith("hermes-") else sid
        attached = uploads_gc.names_in(json.dumps(hermesmod.session_messages(raw)))
        if not hermesmod.delete_session(raw):
            return JSONResponse({"error": "Hermes hat das Löschen nicht bestätigt. Bitte prüfe, ob die Session noch läuft."}, status_code=409)
    else:
        f = PROJECTS_DIR / project / f"{sid}.jsonl"
        try:
            rp = f.resolve()
            if rp.parent.parent != PROJECTS_DIR.resolve():
                return JSONResponse({"error": "not allowed"}, status_code=403)
        except Exception:
            return JSONResponse({"error": "bad path"}, status_code=400)
        if not rp.exists():
            return JSONResponse({"error": "not found"}, status_code=404)
        attached = uploads_gc.names_in(rp.read_bytes())
        rp.unlink()
    uploads_gc.drop_later(attached)
    delete_meta(sid)
    return {"deleted": True, "id": sid}
