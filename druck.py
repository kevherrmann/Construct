#!/usr/bin/env python3
"""druck.py — der Assistent baut und prüft 3D-Druckteile mit forma.

  druck.py bau NAME [--drucker ID] [--material ID]   bauen + prüfen, Vorschau im Chat
  druck.py export NAME [--format 3mf|stl] [--ohne-ausrichten]
  druck.py neu NAME                                   leere .forma-Datei mit Vorlage
  druck.py liste                                      Modelle im Druckordner
  druck.py drucker                                    bekannte Drucker und Materialien
  druck.py sprache [--topic deform|curves|uv|remesh|scene]   forma-Sprachreferenz
  druck.py slicer NAME                                Datei im Slicer öffnen

NAME ist relativ zum Druckordner (Einstellung druck.ordner, sonst <Arbeitsordner>/druck).
"""
import argparse
import shutil
import subprocess
import sys
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from server import druck  # noqa: E402
from server.core import UPLOAD_DIR  # noqa: E402

PRUEFUNGEN = {
    "build_volume": "Bauraum", "bed_adhesion": "Bett-Haftung", "bridges": "Brücken",
    "overhangs": "Überhänge", "wall_thickness": "Wandstärke", "watertight": "Dicht",
    "floating_islands": "Schwebende Teile", "clearance": "Abstand der Teile",
    "material_and_swaps": "Material und Farbwechsel",
}


def _bild(quelle: Path, alt: str) -> str:
    UPLOAD_DIR.mkdir(exist_ok=True)
    ziel = UPLOAD_DIR / f"{uuid.uuid4().hex}{quelle.suffix}"
    shutil.copyfile(quelle, ziel)
    return f"![{alt}](/uploads/{ziel.name})"


def _zahl(v, n=1) -> str:
    return "?" if v is None else f"{v:.{n}f}".replace(".", ",")


def bau(a) -> int:
    e = druck.bauen(a.name, a.drucker, a.material)
    if e["fehler"]:
        print(f"FEHLER beim Bauen von {a.name}:\n{e['fehler']}")
        return 1
    if e.get("bau"):
        print(e["bau"]["text"].strip())
        for w in e["bau"]["warnungen"]:
            print(f"Warnung: {w}")
        for f in e["bau"]["befunde"]:
            print(f"Befund: {f}")
    p = e.get("pruefung") or {}
    w = p.get("werte") or {}
    groesse = " x ".join(_zahl(x) for x in (w.get("size_mm") or []))
    print(f"\nDrucker {p.get('drucker')}, Material {p.get('material')}: "
          f"{'DRUCKBAR' if e['druckbar'] else 'NICHT DRUCKBAR'}")
    print(f"Größe {groesse} mm · {_zahl(w.get('total_mass_g'))} g · "
          f"{_zahl((w.get('total_time_min') or 0) / 60)} h · Farbwechsel {w.get('ams_swap_count')}")
    einheit = p.get("einheit") or {}
    if einheit.get("inferred") and einheit.get("source_unit") != "mm":
        print(f"ACHTUNG: Einheit geraten ({einheit.get('source_unit')}). units(\"mm\") in die Datei schreiben.")
    for h in p.get("hinweise") or []:
        print(f"Hinweis: {h}")
    for g in p.get("probleme") or []:
        print(f"- {PRUEFUNGEN.get(g['pruefung'], g['pruefung'])} [{g['stufe']}, {g['anzahl']}x]: "
              + " | ".join(g["meldungen"][:3]))
    c = druck.cache_dir(druck.pfad(a.name))
    print()
    if (c / "vorschau.png").is_file():
        print(_bild(c / "vorschau.png", f"Vorschau {a.name}"))
    if (c / "heatmap.png").is_file() and not e["druckbar"]:
        print(_bild(c / "heatmap.png", f"Problemstellen {a.name}"))
    return 0 if e["druckbar"] else 2


def export(a) -> int:
    r = druck.exportieren(a.name, a.format, not a.ohne_ausrichten, a.drucker, a.material)
    print(f"Exportiert: {r['datei']} ({r['groesse'] // 1024} KB)")
    if a.format == "3mf":
        print("Im Slicer als Projekt öffnen, nicht importieren.")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="3D-Druckteile mit forma bauen und prüfen")
    sub = ap.add_subparsers(dest="cmd", required=True)
    b = sub.add_parser("bau")
    b.add_argument("name")
    e = sub.add_parser("export")
    e.add_argument("name")
    e.add_argument("--format", default="3mf", choices=druck.EXPORT_ARTEN)
    e.add_argument("--ohne-ausrichten", action="store_true")
    for p in (b, e):
        p.add_argument("--drucker", default="")
        p.add_argument("--material", default="")
    n = sub.add_parser("neu")
    n.add_argument("name")
    sub.add_parser("liste")
    sub.add_parser("drucker")
    s = sub.add_parser("sprache")
    s.add_argument("--topic", default="")
    sl = sub.add_parser("slicer")
    sl.add_argument("name")
    a = ap.parse_args()
    try:
        if a.cmd == "bau":
            return bau(a)
        if a.cmd == "export":
            return export(a)
        if a.cmd == "neu":
            r = druck.neu(a.name)
            print(f"Angelegt: {druck.pfad(r['name'])}")
        elif a.cmd == "liste":
            print(f"Ordner: {druck.ordner()}")
            for m in druck.modelle():
                zustand = ("ungebaut" if m["gebaut"] is None else
                           "Fehler beim Bauen" if m["fehler"] else
                           "veraltet" if m["veraltet"] else
                           "druckbar" if m["druckbar"] else "Probleme")
                print(f"  {m['name']}  ({zustand})")
        elif a.cmd == "drucker":
            st = druck.status()
            print(f"Eingestellt: Drucker {st['drucker'] or '(Vorgabe)'}, Material {st['material']}")
            pr = st["profile"]
            print("Drucker: " + ", ".join(f"{p['id']} ({p['name']})" for p in pr["drucker"]))
            print("Materialien: " + ", ".join(m["id"] for m in pr["materialien"]))
        elif a.cmd == "sprache":
            f = druck.programm("forma")
            if not f:
                raise druck.Fehler("forma ist nicht installiert")
            args = [f, "spec"] + (["--topic", a.topic] if a.topic else [])
            return subprocess.run(args).returncode
        elif a.cmd == "slicer":
            print(f"Geöffnet mit {druck.slicer_oeffnen(a.name)['slicer']}")
    except KeyError as ex:
        print(f"Fehler: gibt es nicht: {ex}", file=sys.stderr)
        return 1
    except druck.Fehler as ex:
        print(f"Fehler: {ex}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    if sys.platform == "win32":
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.exit(main())
