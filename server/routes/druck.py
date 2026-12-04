"""API: 3D-Druck (Logik in server/druck.py)."""
import asyncio

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse

from server import config as cfg
from server import druck


def _kachel_an():
    if not cfg.load_settings()["tiles"].get("druck", False):
        raise HTTPException(status_code=404,
                            detail=cfg.L("Der 3D-Druck ist abgeschaltet", "3D printing is switched off"))


router = APIRouter(prefix="/api/druck", dependencies=[Depends(_kachel_an)])


async def _body(req: Request) -> dict:
    try:
        b = await req.json()
    except Exception:
        return {}
    return b if isinstance(b, dict) else {}


async def _aufruf(fn, *args, **kwargs):
    """Alles, was forma startet oder Dateien liest, im Thread: ein Bau dauert
    Sekunden, und der Server hat nur einen Arbeiter."""
    try:
        return await asyncio.to_thread(fn, *args, **kwargs)
    except KeyError:
        return JSONResponse({"error": cfg.L("Gibt es nicht.", "Does not exist.")}, status_code=404)
    except druck.Fehler as e:
        return JSONResponse({"error": str(e)}, status_code=400)


@router.get("/status")
async def status():
    return await _aufruf(druck.status)


@router.get("/modelle")
async def modelle():
    return {"modelle": await asyncio.to_thread(druck.modelle)}


@router.get("/modell")
async def modell_lesen(name: str):
    return await _aufruf(druck.lesen, name)


@router.put("/modell")
async def modell_speichern(req: Request):
    b = await _body(req)
    return await _aufruf(druck.speichern, str(b.get("name") or ""), str(b.get("text") or ""))


@router.post("/neu")
async def modell_neu(req: Request):
    b = await _body(req)
    return await _aufruf(druck.neu, str(b.get("name") or ""))


@router.get("/ergebnis")
async def ergebnis(name: str):
    return {"ergebnis": await asyncio.to_thread(druck.ergebnis, name)}


@router.post("/bauen")
async def bauen(req: Request):
    b = await _body(req)
    return await _aufruf(druck.bauen, str(b.get("name") or ""),
                         str(b.get("drucker") or ""), str(b.get("material") or ""))


@router.post("/export")
async def export(req: Request):
    b = await _body(req)
    return await _aufruf(druck.exportieren, str(b.get("name") or ""), str(b.get("art") or "3mf"),
                         b.get("orient", True) is not False,
                         str(b.get("drucker") or ""), str(b.get("material") or ""))


@router.post("/slicer")
async def slicer(req: Request):
    b = await _body(req)
    return await _aufruf(druck.slicer_oeffnen, str(b.get("name") or ""))


@router.get("/datei")
async def datei(name: str, art: str):
    r = await _aufruf(druck.cache_datei, name, art)
    if isinstance(r, JSONResponse):
        return r
    typ = "model/gltf-binary" if r.suffix == ".glb" else "image/png"
    return FileResponse(r, media_type=typ, headers={"Cache-Control": "no-store"})
