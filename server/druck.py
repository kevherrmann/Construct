"""3D-Druck: Modelle mit forma bauen, für den Drucker prüfen und exportieren.

forma (https://github.com/wrong-nebula/forma) steht unter GPL. Darum wird es
hier nie eingebunden, sondern nur als eigenständiges Programm aufgerufen:
`forma` baut aus einer .forma-Datei ein Netz, `forma-print` prüft ein Netz
gegen Drucker und Material und schreibt 3MF/STL. Fehlen die Programme, zeigt
die Kachel, wie man sie bekommt, und alles andere bleibt unberührt.

Jedes Modell bekommt neben sich einen Ordner `.forma/<name>/` mit dem, was der
letzte Bau ergab: modell.glb (für die 3D-Ansicht), vorschau.png, heatmap.png und
ergebnis.json. Ob die Kachel oder der Assistent (druck.py) gebaut hat, ist egal:
beide schreiben dorthin, die Kachel sieht es am Zeitstempel.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

from server import config as cfg

MODELL_ARTEN = (".forma", ".stl", ".obj", ".glb", ".3mf")
CACHE = ".forma"
NAME_MAX = 120
QUELLE_MAX = 512 * 1024
ZEIT_BAU = 120
ZEIT_PRUEFUNG = 300

VORLAGE = '''units("mm")

// Maße in Millimetern. Ein Teil je Farbe, höchstens vier (mat(..., color=(r,g,b))).
grundplatte = box(60, 40, 4) | bevel(vertical, 4, segs=4) | mat("pla", color=(0.2, 0.8, 0.3))
'''


class Fehler(Exception):
    pass


# ---------------------------------------------------------------- Programme

def _suchpfad() -> str:
    """PATH plus die Orte, an die `cargo install` und eigene Builds legen.
    Der Dienst startet mit einem kargen PATH ohne ~/.local/bin."""
    extra = [Path.home() / ".local" / "bin", Path.home() / ".cargo" / "bin"]
    eigen = os.environ.get("FORMA_BIN_DIR", "").strip()
    if eigen:
        extra.insert(0, Path(eigen).expanduser())
    return os.pathsep.join([*(str(p) for p in extra), os.environ.get("PATH", "")])


def programm(name: str) -> str | None:
    return shutil.which(name, path=_suchpfad())


def _version(pfad: str | None) -> str:
    if not pfad:
        return ""
    try:
        r = subprocess.run([pfad, "--version"], capture_output=True, text=True, timeout=10)
        return (r.stdout or r.stderr).strip().splitlines()[0][:80]
    except Exception:
        return ""


# ---------------------------------------------------------------- Einstellungen

def einstellungen() -> dict:
    return cfg.load_settings().get("druck") or dict(cfg.DEFAULT_SETTINGS["druck"])


def ordner() -> Path:
    eigen = (einstellungen().get("ordner") or "").strip()
    if eigen:
        return Path(eigen).expanduser()
    from server.core import WORKSPACE
    return Path(WORKSPACE) / "druck"


_PROFILE: dict = {}


def profile() -> dict:
    """Drucker und Materialien, die forma-print kennt (einmal gelesen)."""
    fp = programm("forma-print")
    if not fp:
        return {"drucker": [], "materialien": []}
    if _PROFILE.get("pfad") == fp:
        return _PROFILE["daten"]
    try:
        r = subprocess.run([fp, "profiles", "--json"], capture_output=True, text=True, timeout=20)
        d = json.loads(r.stdout)
    except Exception:
        return {"drucker": [], "materialien": []}
    daten = {
        "drucker": [{
            "id": p.get("id"), "name": p.get("name") or p.get("id"),
            "technik": p.get("tech"), "bauraum": p.get("build_volume_mm"),
            "farben": p.get("multi_material_slots") or 1,
        } for p in d.get("printers") or [] if p.get("id")],
        "materialien": [{
            "id": m.get("id"), "name": m.get("name") or m.get("id"), "technik": m.get("tech"),
            "dichte": m.get("density_g_cm3"),
        } for m in d.get("materials") or [] if m.get("id")],
    }
    _PROFILE.update(pfad=fp, daten=daten)
    return daten


def drucker_wahl() -> str:
    """Eingestellter Drucker, sonst ein Elegoo Centauri, sonst forma-print-Vorgabe ("")."""
    eigen = (einstellungen().get("drucker") or "").strip()
    ids = [p["id"] for p in profile()["drucker"]]
    if eigen and (not ids or eigen in ids):
        return eigen
    for i in ids:
        if "centauri" in i:
            return i
    return ""


def material_wahl() -> str:
    eigen = (einstellungen().get("material") or "").strip()
    return eigen or "PLA"


def status() -> dict:
    f, fp = programm("forma"), programm("forma-print")
    o = ordner()
    return {
        "forma": bool(f), "forma_print": bool(fp),
        "version": _version(f), "version_print": _version(fp),
        "ordner": str(o), "ordner_da": o.is_dir(),
        "drucker": drucker_wahl(), "material": material_wahl(),
        "profile": profile(),
    }


# ---------------------------------------------------------------- Dateien

def pfad(name: str, ordner_: Path | None = None) -> Path:
    """Modell im Druckordner. Nichts außerhalb, nichts Verstecktes."""
    o = (ordner_ or ordner()).resolve()
    name = (name or "").strip().replace("\\", "/")
    if not name or len(name) > NAME_MAX or name.startswith("/"):
        raise Fehler(cfg.L("Ungültiger Name", "Invalid name"))
    teile = name.split("/")
    # "bau halter" statt "bau halter.forma": ohne Endung ist die .forma gemeint
    if teile[-1] and "." not in teile[-1]:
        name += ".forma"
        teile[-1] += ".forma"
    if any(not t or t.startswith(".") for t in teile):
        raise Fehler(cfg.L("Ungültiger Name", "Invalid name"))
    p = (o / name).resolve()
    if o not in p.parents:
        raise Fehler(cfg.L("Ungültiger Name", "Invalid name"))
    if p.suffix.lower() not in MODELL_ARTEN:
        raise Fehler(cfg.L("Unbekannte Dateiart", "Unknown file type"))
    return p


def cache_dir(p: Path, ordner_: Path | None = None) -> Path:
    o = (ordner_ or ordner()).resolve()
    rel = p.resolve().relative_to(o)
    return o / CACHE / str(rel).replace(os.sep, "__")


def ergebnis(name: str) -> dict | None:
    try:
        p = pfad(name)
        return json.loads((cache_dir(p) / "ergebnis.json").read_text(encoding="utf-8"))
    except (Fehler, OSError, ValueError):
        return None


def modelle() -> list[dict]:
    """Modelle im Druckordner und eine Ebene darunter, neueste zuerst."""
    o = ordner()
    if not o.is_dir():
        return []
    out = []
    kandidaten = [*o.glob("*"), *o.glob("*/*")]
    for p in kandidaten:
        rel = p.relative_to(o)
        if p.suffix.lower() not in MODELL_ARTEN or not p.is_file():
            continue
        if any(t.startswith(".") for t in rel.parts):
            continue
        # Exporte liegen neben ihrer .forma-Datei: nicht als eigenes Modell zeigen
        if p.suffix.lower() != ".forma" and p.with_suffix(".forma").exists():
            continue
        st = p.stat()
        e = ergebnis(str(rel).replace(os.sep, "/"))
        out.append({
            "name": str(rel).replace(os.sep, "/"),
            "art": p.suffix.lower()[1:],
            "groesse": st.st_size,
            "geaendert": st.st_mtime,
            "gebaut": e.get("zeit") if e else None,
            "druckbar": e.get("druckbar") if e else None,
            "fehler": bool(e and e.get("fehler")),
            "veraltet": bool(e) and e.get("quelle_mtime") != st.st_mtime,
        })
    out.sort(key=lambda m: -m["geaendert"])
    return out


def lesen(name: str) -> dict:
    p = pfad(name)
    if p.suffix.lower() != ".forma":
        raise Fehler(cfg.L("Nur .forma-Dateien sind Text", "Only .forma files are text"))
    if not p.is_file():
        raise KeyError(name)
    return {"name": name, "text": p.read_text(encoding="utf-8", errors="replace"),
            "geaendert": p.stat().st_mtime}


def speichern(name: str, text: str, neu: bool = False) -> dict:
    p = pfad(name)
    if p.suffix.lower() != ".forma":
        raise Fehler(cfg.L("Nur .forma-Dateien lassen sich bearbeiten",
                           "Only .forma files can be edited"))
    if len(text.encode("utf-8")) > QUELLE_MAX:
        raise Fehler(cfg.L("Datei zu groß", "File too large"))
    if neu and p.exists():
        raise Fehler(cfg.L("Gibt es schon", "Already exists"))
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(f".{p.name}.tmp")
    tmp.write_text(text, encoding="utf-8")
    os.replace(tmp, p)
    return {"name": name, "geaendert": p.stat().st_mtime}


def neu(name: str) -> dict:
    name = name.strip()
    if not name.lower().endswith(".forma"):
        name += ".forma"
    name = re.sub(r"[^\w./ -]", "_", name)
    return speichern(name, VORLAGE, neu=True)


# ---------------------------------------------------------------- Bauen

_SPERREN: dict[str, threading.Lock] = {}
_SPERREN_LOCK = threading.Lock()


def _sperre(schluessel: str) -> threading.Lock:
    with _SPERREN_LOCK:
        return _SPERREN.setdefault(schluessel, threading.Lock())


def _json_aus(text: str) -> dict | None:
    text = (text or "").strip()
    if not text:
        return None
    try:
        d = json.loads(text)
        return d if isinstance(d, dict) else None
    except ValueError:
        # Hinweiszeilen vor dem JSON: ab der ersten Zeile, die mit { beginnt
        i = text.find("\n{")
        if i >= 0:
            return _json_aus(text[i + 1:])
        return None


def _starten(args: list[str], zeit: int, cwd: Path) -> tuple[int, str, str]:
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=zeit, cwd=str(cwd),
                           encoding="utf-8", errors="replace")
        return r.returncode, r.stdout, r.stderr
    except subprocess.TimeoutExpired:
        return -1, "", cfg.L(f"Abgebrochen nach {zeit} s", f"Stopped after {zeit} s")


def _issues_buendeln(issues: list[dict]) -> list[dict]:
    """forma-print meldet je Fläche: 150 gleiche Brücken-Zeilen sind für Menschen
    eine. Je Prüfung die schwerste Stufe, die Zahl und bis zu fünf Meldungen."""
    rang = {"Critical": 3, "Warning": 2, "Info": 1}
    gruppen: dict[str, dict] = {}
    for i in issues or []:
        k = i.get("check") or "?"
        g = gruppen.setdefault(k, {"pruefung": k, "stufe": "Info", "anzahl": 0, "meldungen": [],
                                   "orte": []})
        g["anzahl"] += 1
        st = i.get("severity") or "Info"
        if rang.get(st, 0) > rang.get(g["stufe"], 0):
            g["stufe"] = st
        # Zahlen gleichmachen, damit "z=176.27" und "z=856.27" eine Meldung sind
        muster = re.sub(r"-?\d+(\.\d+)?", "#", i.get("message") or "")
        if muster not in (m[0] for m in g["meldungen"]) and len(g["meldungen"]) < 5:
            g["meldungen"].append((muster, i.get("message") or ""))
        ort = i.get("location_mm")
        if isinstance(ort, list) and len(g["orte"]) < 20:
            g["orte"].append(ort)
    out = []
    for g in gruppen.values():
        g["meldungen"] = [m[1] for m in g["meldungen"]]
        out.append(g)
    out.sort(key=lambda g: (-rang.get(g["stufe"], 0), g["pruefung"]))
    return out


def bauen(name: str, drucker: str = "", material: str = "") -> dict:
    """Modell bauen (nur .forma), prüfen und das Ergebnis neben das Modell legen."""
    f, fp = programm("forma"), programm("forma-print")
    p = pfad(name)
    if not p.is_file():
        raise KeyError(name)
    ist_forma = p.suffix.lower() == ".forma"
    if ist_forma and not f:
        raise Fehler(cfg.L("forma ist nicht installiert", "forma is not installed"))
    if not fp:
        raise Fehler(cfg.L("forma-print ist nicht installiert", "forma-print is not installed"))
    drucker = drucker or drucker_wahl()
    material = material or material_wahl()
    c = cache_dir(p)
    with _sperre(str(c)):
        c.mkdir(parents=True, exist_ok=True)
        quelle_mtime = p.stat().st_mtime
        t0 = time.time()
        e: dict = {
            "name": name, "zeit": t0, "quelle_mtime": quelle_mtime,
            "drucker": drucker, "material": material,
            "fehler": "", "bau": None, "pruefung": None, "druckbar": None,
        }
        for alt in ("modell.glb", "vorschau.png", "heatmap.png"):
            (c / alt).unlink(missing_ok=True)

        if ist_forma:
            code, out, err = _starten(
                [f, "eval", "--scene", "--json", "--strict", "--critique",
                 "--out", str(c / "modell.glb"), "--render", str(c / "vorschau.png"),
                 "--view", "quad", "--size", "768", str(p)], ZEIT_BAU, p.parent)
            d = _json_aus(out)
            if not d or not d.get("ok"):
                e["fehler"] = (d or {}).get("error") or err.strip() or out.strip() or \
                    cfg.L("forma brach ohne Meldung ab", "forma failed without a message")
            else:
                e["bau"] = {
                    "warnungen": d.get("warnings") or [],
                    "befunde": (d.get("lint") or {}).get("findings") or [],
                    "teile": {k: {
                        "groesse": v.get("size"), "volumen": v.get("volume"),
                        "dicht": v.get("watertight"), "dreiecke": v.get("tris"),
                        "komponenten": v.get("components"),
                    } for k, v in (d.get("parts") or {}).items()},
                    "text": d.get("text") or "",
                    "ms": d.get("elapsed_ms"),
                }
        else:
            # Fremdes Netz: für die Ansicht in GLB wandeln
            code, out, err = _starten([fp, "export", str(p), "--out", str(c / "modell.glb"),
                                       "--no-thumbnail"], ZEIT_BAU, p.parent)
            if code != 0:
                e["fehler"] = err.strip() or out.strip()

        if not e["fehler"]:
            args = [fp, "check", str(p), "--json", "--heatmap", str(c / "heatmap.png")]
            if drucker:
                args += ["--printer", drucker]
            if material:
                args += ["--material", material]
            code, out, err = _starten(args, ZEIT_PRUEFUNG, p.parent)
            d = _json_aus(out)
            if not d or "checks" not in d:
                e["fehler"] = err.strip() or out.strip() or \
                    cfg.L("Die Prüfung brach ohne Meldung ab", "The check failed without a message")
            else:
                st = d.get("stats") or {}
                e["pruefung"] = {
                    "drucker": d.get("printer_id"), "material": d.get("material_id"),
                    "checks": d.get("checks") or {},
                    "probleme": _issues_buendeln(d.get("issues") or []),
                    "werte": {k: st.get(k) for k in (
                        "size_mm", "volume_cm3", "part_mass_g", "purge_mass_g", "total_mass_g",
                        "print_time_min", "swap_time_min", "total_time_min", "ams_swap_count",
                        "unique_materials", "overhang_area_mm2", "min_wall_measured_mm",
                        "bed_contact_area_mm2", "floating_island_count")},
                    "einheit": d.get("unit") or {},
                    # z. B. "Hilfsteil liegt ganz in einem anderen und wird ignoriert"
                    "hinweise": [str(w) for w in (d.get("input_warnings") or [])][:20],
                }
                e["druckbar"] = bool(d.get("printable"))
        e["dauer"] = round(time.time() - t0, 2)
        e["dateien"] = {k: (c / f"{k}.{x}").is_file() for k, x in
                        (("modell", "glb"), ("vorschau", "png"), ("heatmap", "png"))}
        tmp = c / "ergebnis.json.tmp"
        tmp.write_text(json.dumps(e, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, c / "ergebnis.json")
        return e


def cache_datei(name: str, art: str) -> Path:
    dateien = {"modell": "modell.glb", "vorschau": "vorschau.png", "heatmap": "heatmap.png"}
    if art not in dateien:
        raise Fehler(cfg.L("Unbekannte Datei", "Unknown file"))
    ziel = cache_dir(pfad(name)) / dateien[art]
    if not ziel.is_file():
        raise KeyError(art)
    return ziel


# ---------------------------------------------------------------- Export, Slicer

EXPORT_ARTEN = ("3mf", "stl")


def exportieren(name: str, art: str = "3mf", orient: bool = True,
                drucker: str = "", material: str = "") -> dict:
    fp = programm("forma-print")
    if not fp:
        raise Fehler(cfg.L("forma-print ist nicht installiert", "forma-print is not installed"))
    if art not in EXPORT_ARTEN:
        raise Fehler(cfg.L("Unbekanntes Format", "Unknown format"))
    p = pfad(name)
    if not p.is_file():
        raise KeyError(name)
    ziel = p.with_suffix(f".{art}")
    if ziel == p:
        ziel = p.with_name(f"{p.stem}-export.{art}")
    args = [fp, "export", str(p), "--out", str(ziel), "--json"]
    drucker = drucker or drucker_wahl()
    material = material or material_wahl()
    if drucker:
        args += ["--printer", drucker]
    if material:
        args += ["--material", material]
    if orient:
        args.append("--orient")
    code, out, err = _starten(args, ZEIT_PRUEFUNG, p.parent)
    if code != 0 or not ziel.is_file():
        raise Fehler(err.strip() or out.strip() or cfg.L("Export fehlgeschlagen", "Export failed"))
    return {"datei": str(ziel), "name": str(ziel.relative_to(ordner().resolve())).replace(os.sep, "/"),
            "groesse": ziel.stat().st_size, "info": _json_aus(out)}


def _slicer_befehl() -> list[str] | None:
    """Elegoo Slicer, sonst OrcaSlicer (beide verstehen die 3MF als Projekt)."""
    for b in ("elegoo-slicer", "ElegooSlicer", "orca-slicer", "OrcaSlicer"):
        if pf := shutil.which(b):
            return [pf]
    if sys.platform.startswith("linux") and (fl := shutil.which("flatpak")):
        try:
            r = subprocess.run([fl, "list", "--app", "--columns=application"],
                               capture_output=True, text=True, timeout=10)
            apps = r.stdout.split()
        except Exception:
            apps = []
        for app in ("com.elegoo.ElegooSlicer", "com.orcaslicer.OrcaSlicer", "io.github.softfever.OrcaSlicer"):
            if app in apps:
                return [fl, "run", app]
    return None


def slicer_oeffnen(name: str) -> dict:
    """Die exportierte Datei im Slicer öffnen (getrennt vom Server, damit er nicht wartet)."""
    p = pfad(name)
    if not p.is_file():
        raise KeyError(name)
    befehl = _slicer_befehl()
    if befehl:
        args, wie = [*befehl, str(p)], befehl[-1]
    elif sys.platform == "win32":
        os.startfile(str(p))   # noqa: S606
        return {"slicer": "windows"}
    else:
        opener = "open" if sys.platform == "darwin" else "xdg-open"
        args, wie = [opener, str(p)], opener
    kw: dict = {"stdin": subprocess.DEVNULL, "stdout": subprocess.DEVNULL,
                "stderr": subprocess.DEVNULL, "cwd": str(p.parent)}
    if os.name != "nt":
        kw["start_new_session"] = True
    subprocess.Popen(args, **kw)   # noqa: S603
    return {"slicer": wie}


# ---------------------------------------------------------------- Assistent

CLI = Path(__file__).resolve().parent.parent / "druck.py"


def anleitung() -> str:
    """Fest, darf in den Systemprompt (ändert sich nur mit Einstellungen)."""
    befehl = f'"{sys.executable}" "{CLI}"'
    o = ordner()
    if cfg.lang() == "en":
        return ("## 3D printing (3D Print tile)\n"
                f"Technical print parts are written as .forma files in `{o}` and built with forma. "
                f"Commands: `{befehl} bau NAME` (build, check for the printer, prints a preview image line "
                "to copy into your answer) · `export NAME [--format 3mf|stl]` · `neu NAME` · `drucker` · "
                "`sprache [--topic deform|curves|uv|remesh|scene]` (the forma language reference; read it "
                "before writing your first model in a session).\n"
                "Rules: start every file with `units(\"mm\")`. One part per colour with "
                "mat(\"pla\", color=(r,g,b)), at most 4 colours; colour parts touch exactly (text sits on "
                "the plate top), they never sink into each other. Name helper parts with a leading `_`. "
                "text3d knows only A-Z, 0-9 and - . _ : and needs at least 12 mm height. "
                "Build after each change, fix every "
                "critical finding before exporting. The 3MF must be opened in the slicer as a project, "
                "not imported. For organic free-form shapes (figures, fruit) the Python/SDF route is "
                "still the better tool.")
    return ("## 3D-Druck (Kachel 3D-Druck)\n"
            f"Technische Druckteile schreibst du als .forma-Datei in `{o}` und baust sie mit forma. "
            f"Befehle: `{befehl} bau NAME` (bauen, für den Drucker prüfen, gibt eine Vorschau-Zeile aus, "
            "die du in die Antwort übernimmst) · `export NAME [--format 3mf|stl]` · `neu NAME` · "
            "`drucker` · `sprache [--topic deform|curves|uv|remesh|scene]` (die Sprachreferenz von "
            "forma; lies sie, bevor du in einer Sitzung das erste Modell schreibst).\n"
            "Regeln: jede Datei beginnt mit `units(\"mm\")`. Ein Teil je Farbe mit "
            "mat(\"pla\", color=(r,g,b)), höchstens 4 Farben; Farbteile liegen exakt aneinander (Schrift "
            "auf der Plattenoberkante), nie ineinander. Hilfsteile mit `_` am Anfang benennen. "
            "text3d kennt nur A-Z, 0-9 und - . _ : und braucht mindestens 12 mm Höhe. "
            "Nach jeder Änderung bauen, jeden "
            "kritischen Befund vor dem Export beheben. Die 3MF im Slicer als Projekt öffnen, nicht "
            "importieren. Für organische Freiformen (Figuren, Früchte) bleibt der Python/SDF-Weg besser.")


def chat_anhang(name: str) -> str:
    """Kontext für Nachrichten aus der Kachel: welches Modell gerade offen ist."""
    try:
        if not cfg.load_settings()["tiles"].get("druck", False):
            return ""
        p = pfad(name)
    except Exception:
        return ""
    if not p.is_file():
        return ""
    return "\n\n[" + cfg.L(f"3D-Druck-Kachel: offen ist {p}", f"3D print tile: open is {p}") + "]"
