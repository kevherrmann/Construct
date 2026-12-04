"""Einstellungen der Installation — die eine Stelle, die app.py und llm.py teilen.

Was hier liegt, gehört zu DIESEM Rechner, nicht zum Programm: welche Kacheln
sichtbar sind, welche Farbwelt läuft, wie der Hintergrund aussieht und wie die
Beteiligten heißen. Darum steht `settings.json` in `.gitignore` — wer das
Repository klont, startet mit den Vorgaben und richtet sich seins selbst ein.

Serverseitig und nicht im Browser, weil die Oberfläche mal aus dem eigenen
Fenster und mal aus dem Browser bedient wird; localStorage wäre pro Browser
eine andere Wahrheit.

Geprüft wird beim Lesen UND beim Schreiben: die Datei lässt sich von Hand
bearbeiten, und ein Tippfehler darin soll die Oberfläche nicht zerlegen.
"""
import json
import re
import os
from pathlib import Path

# Liegt in server/ — Daten und Einstellungen bleiben im Projektordner darüber.
BASE_DIR = Path(__file__).resolve().parent.parent
SETTINGS_FILE = BASE_DIR / "settings.json"

# Kacheln, die sich abschalten lassen. "sessions" (der Chat) fehlt mit Absicht:
# eine Oberfläche ohne ihren Hauptzweck wäre eine Sackgasse, aus der man sich
# nicht mehr herausklicken kann. "tickets" ist zugleich der Hauptschalter des
# Boards (server/tickets.py): aus = kein Commit wird zur Karte. "dokumente"
# ebenso: aus = keine API, kein Block im Prompt (server/dokumente/). "druck"
# ebenso (server/druck.py).
OPTIONAL_TILES = ("skills", "kalender", "mail", "mcp", "tickets", "dokumente", "druck")
BG_MODES = ("matrix", "image", "plain")
# Schriften, die das Frontend mitbringt (frontend/src/lib/fonts.ts).
# "" = automatisch: Inter.
FONTS = ("", "share-tech-mono", "jetbrains-mono", "ibm-plex-mono", "space-grotesk", "exo-2", "inter")
# Die Farben selbst stehen im CSS. Hier nur die erlaubten Schlüssel — der
# Server soll nicht mitentscheiden, wie etwas aussieht, nur was gewählt ist.
THEMES = ("matrix", "bernstein", "eis", "space", "asche", "blut", "papier", "nebel")
# Sprache der Oberfläche UND des Assistenten. Englisch als Vorgabe: das
# Repository ist öffentlich, Deutsch schaltet man sich im ⚙-Dialog um.
LANGS = ("en", "de")

DEFAULT_SETTINGS = {
    "theme": "matrix",
    "font": "",
    "lang": "en",
    # Leerer Nutzername = neutrale Anrede. Ein voreingestellter Vorname wäre in
    # einem Repository, das andere klonen, schlicht der falsche Mensch.
    "names": {"user": "", "assistant": "Cody"},
    # Eigene Bilder statt der mitgelieferten. Leer = Vorgabe (Assistent) bzw.
    # Anfangsbuchstabe (Nutzer).
    "avatars": {"user": "", "assistant": ""},
    # Ablage von Hermes. Leer = dessen Standard (~/.hermes). Konfigurierbar,
    # weil dieser Ordner belegt sein kann — etwa von einem Container, der
    # unter fremder Benutzerkennung lief und ihn unlesbar zurückließ.
    "hermes": {"home": ""},
    # Zurückhaltende Vorgabe: wer frisch klont, bekommt Chat und Kalender.
    # Alles Weitere schaltet er sich selbst dazu und weiß dann, was es tut.
    "tiles": {"skills": False, "kalender": True, "mail": False, "mcp": False,
              "tickets": False, "dokumente": False, "druck": False},
    # dim = Abdunklung des Hintergrundbildes in Prozent. Farbige Schrift auf
    # einem hellen Foto ist unlesbar, darum ein hoher Startwert.
    "background": {"mode": "matrix", "image": "", "dim": 60},
    # Claude Code und Hermes beim Start aktuell halten (updates.py).
    # interval_h = Mindestabstand zwischen zwei Prüfungen, 0 = jeder Start.
    # construct: CONSTRUCT selbst per git beim Start (selfupdate.py).
    "updates": {"auto": True, "interval_h": 6, "construct": True},
    # Vorlesen über Gemini TTS (tts.py) — nutzt den Gemini-Key aus llm.py.
    # auto = jede neue Antwort sofort vorlesen. Stimme und Sprechanweisung
    # je Oberflächensprache: eine deutsche Stimme liest Englisch mit Akzent.
    # engine "lokal" = Chatterbox auf dem eigenen Rechner (tts_lokal.py) statt
    # Gemini. Aus, bis man es unter ⚙ ausdrücklich einschaltet: es belegt
    # Grafikspeicher. probe = Stimmprobe (eigener Upload), die die lokale
    # Stimme nachahmt; leer = deren eingebaute Stimme.
    "tts": {"auto": False, "engine": "gemini", "model": "gemini-3.8-flash-lite-tts",
            "voice": {"de": "de-de-podcaster-3", "en": "en-us-podcaster-6"},
            "style": {"de": "", "en": ""},
            "probe": {"de": "", "en": ""}},
    # Bilder erzeugen (images.py, bild.py) über fal.ai. Der Key liegt wie die
    # anderen Anbieter-Keys in .llm-config.json, hier nur die Modellwahl.
    "images": {"model": "openai/gpt-image-2"},
    # Automatische Modellwahl. Vorerst nur als Schattenbetrieb: ein kleines
    # Modell schlägt bei jeder neuen Session eins vor, protokolliert wird nur
    # (auto_modell.py). Ohne Schalter in der Oberfläche, Vorgabe aus.
    "auto": {"schatten": False},
    # Team-Modus (server/team/): eine Firma aus KI-Mitarbeitern neben dem
    # einzelnen Assistenten. An = der Assistent fragt bei großen Aufgaben, ob sie
    # an die Firma gehen darf; die Mitarbeiter schreiben dann im selben Chat.
    "team": {"aktiv": False},
    # Klänge im Construct-Raum (frontend/src/lib/klang.ts), alles im Browser
    # erzeugt: Effekte = Tippen, Öffnen/Schließen, Uhr; Musik = leise Coding-
    # Musik im Hintergrund. lautstaerke in Prozent, gilt für beides.
    "sound": {"effekte": True, "musik": True, "lautstaerke": 40},
    # 3D-Druck (server/druck.py): Ordner der Modelle (leer = <Arbeitsordner>/druck),
    # Drucker und Material als forma-print-Kennung (leer = Vorgabe).
    "druck": {"ordner": "", "drucker": "", "material": ""},
}

IMAGE_MODELS = ("openai/gpt-image-2", "fal-ai/flux-pro/v1.1-ultra", "fal-ai/nano-banana-pro")

# Ist das gewählte Claude-Modell überlastet oder nicht erreichbar, springt die
# CLI auf das nächste der Liste (zu Beginn jeder Nachricht wird wieder das
# eigentliche versucht). Welches wirklich lief, meldet `modelUsage`.
_FALLBACK = {
    "claude-fable-5-2": "claude-opus-5-5,claude-sonnet-5-5",
    # Aus der Auswahl genommen; gespeichert kann es noch sein (geplante Aufgaben).
    "claude-fable-5-1": "claude-fable-5-2,claude-opus-5-5",
    "claude-opus-5-5": "claude-sonnet-5-5,claude-haiku-5-5",
    "claude-sonnet-5-5": "claude-opus-5-5,claude-haiku-5-5",
    "claude-haiku-5-5": "claude-sonnet-5-5",
}


# Aufwand für Läufe ohne eigenen Schalter (Telegram, geplante Aufgaben) —
# derselbe wie die Vorgabe im Chat (frontend: DEFAULT_EFFORT).
DEFAULT_EFFORT = "high"


def fallback_models(model: str) -> str:
    """Wert für `--fallback-model`; "" (Konto-Standard) und Unbekanntes → Sonnet."""
    return _FALLBACK.get(model, "claude-sonnet-5-5,claude-haiku-5-5")


TTS_MODELS = ("gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts")
TTS_ENGINES = ("gemini", "lokal")


def _clean_tts(src: dict, cur: dict):
    """Übernimmt gültige TTS-Felder aus src nach cur (für Laden und Patch)."""
    if "auto" in src:
        cur["auto"] = bool(src["auto"])
    if src.get("model") in TTS_MODELS:
        cur["model"] = src["model"]
    if src.get("engine") in TTS_ENGINES:
        cur["engine"] = src["engine"]
    probe = src.get("probe")
    for lang, v in probe.items() if isinstance(probe, dict) else ():
        if lang in LANGS:
            cur["probe"][lang] = _clean_image(v)   # nur eigene Uploads, wie bei Bildern
    voice, style = src.get("voice"), src.get("style")
    # Frühe Fassung speicherte eine einzelne Stimme — die gehört zur Sprache
    # ihres Kürzels (de-de-…, en-us-…), die Sprechanweisung dann zu Deutsch.
    if isinstance(voice, str):
        voice = {"en" if voice.lower().startswith("en-") else "de": voice}
    if isinstance(style, str):
        style = {"de": style}
    for lang, v in (voice or {}).items() if isinstance(voice, dict) else ():
        if lang in LANGS:
            v = re.sub(r"[^\w.\-]", "", str(v or ""))[:80]
            cur["voice"][lang] = v or DEFAULT_SETTINGS["tts"]["voice"][lang]
    for lang, v in (style or {}).items() if isinstance(style, dict) else ():
        if lang in LANGS:
            cur["style"][lang] = str(v or "").strip()[:200]


def _clean_name(v, fallback: str = "") -> str:
    v = str(v or "").strip()
    return v[:40] if v else fallback


def _clean_image(v) -> str:
    """Nur eigene Uploads zulassen.

    Ein freier Pfad hier wäre eine Einladung, sich per Einstellung beliebige
    Dateien in die Seite zu laden.
    """
    v = str(v or "").strip()
    return v if (v.startswith("/uploads/") and ".." not in v and "//" not in v[1:]) else ""


def load_settings(_umgebung: bool = True) -> dict:
    out = json.loads(json.dumps(DEFAULT_SETTINGS))   # tiefe Kopie
    try:
        raw = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
    except Exception:
        return _env(out) if _umgebung else out
    if not isinstance(raw, dict):
        return _env(out) if _umgebung else out
    if raw.get("theme") in THEMES:
        out["theme"] = raw["theme"]
    elif raw.get("theme") == "plasma":
        # Kurzzeitig war Plasma ein eigenes Theme (violett); "space" kommt dem
        # damaligen Violett am nächsten.
        out["theme"] = "space"
    if raw.get("font") in FONTS:
        out["font"] = raw["font"]
    if raw.get("lang") in LANGS:
        out["lang"] = raw["lang"]
    h = raw.get("hermes") or {}
    out["hermes"]["home"] = str(h.get("home") or "").strip()[:400]
    av = raw.get("avatars") or {}
    out["avatars"]["user"] = _clean_image(av.get("user"))
    out["avatars"]["assistant"] = _clean_image(av.get("assistant"))
    names = raw.get("names") or {}
    out["names"]["user"] = _clean_name(names.get("user"))
    out["names"]["assistant"] = _clean_name(names.get("assistant"),
                                            DEFAULT_SETTINGS["names"]["assistant"])
    for k, v in (raw.get("tiles") or {}).items():
        if k in OPTIONAL_TILES:
            out["tiles"][k] = bool(v)
    bg = raw.get("background") or {}
    if bg.get("mode") in BG_MODES:
        out["background"]["mode"] = bg["mode"]
    elif bg.get("mode") == "plasma":
        # Das bewegte Plasma-Feld (WebGL) gibt es nicht mehr; ohne Grafikkarte
        # zeigte die Oberfläche dafür schon immer den Regen.
        out["background"]["mode"] = "matrix"
    out["background"]["image"] = _clean_image(bg.get("image"))
    try:
        out["background"]["dim"] = max(0, min(100, int(bg.get("dim"))))
    except Exception:
        pass
    up = raw.get("updates") or {}
    if "auto" in up:
        out["updates"]["auto"] = bool(up["auto"])
    if "construct" in up:
        out["updates"]["construct"] = bool(up["construct"])
    try:
        out["updates"]["interval_h"] = max(0, min(720, int(up.get("interval_h"))))
    except Exception:
        pass
    _clean_tts(raw.get("tts") or {}, out["tts"])
    _clean_extras(raw, out)
    return _env(out) if _umgebung else out


def _env(out: dict) -> dict:
    """Der Prüfstand startet einen eigenen Server, in dem der Team-Modus an sein muss,
    ohne dass settings.json der Installation angefasst wird."""
    if os.environ.get("CONSTRUCT_TEAM") == "1":
        out["team"]["aktiv"] = True
    return out


def _abschnitt(src: dict, key: str) -> dict:
    """Ein Abschnitt der Einstellungen — von Hand zu `"team": true` vertippt, legte
    er sonst jede Anfrage lahm, die Einstellungen liest."""
    v = src.get(key)
    return v if isinstance(v, dict) else {}


def _clean_extras(src: dict, cur: dict):
    """Bildmodell, Schattenbetrieb, Team und Klang (für Laden und Patch)."""
    im = _abschnitt(src, "images")
    if im.get("model") in IMAGE_MODELS:
        cur["images"]["model"] = im["model"]
    au = _abschnitt(src, "auto")
    if "schatten" in au:
        cur["auto"]["schatten"] = bool(au["schatten"])
    te = _abschnitt(src, "team")
    if "aktiv" in te:
        cur["team"]["aktiv"] = bool(te["aktiv"])
    dr = _abschnitt(src, "druck")
    for k, n in (("ordner", 400), ("drucker", 60), ("material", 60)):
        if k in dr:
            cur["druck"][k] = str(dr[k] or "").strip()[:n]
    so = _abschnitt(src, "sound")
    for k in ("effekte", "musik"):
        if k in so:
            cur["sound"][k] = bool(so[k])
    if "lautstaerke" in so:
        try:
            cur["sound"]["lautstaerke"] = max(0, min(100, int(so["lautstaerke"])))
        except Exception:
            pass


def _kaputte_einstellungen_aufheben():
    """Vor dem Speichern: eine settings.json, die sich nicht lesen lässt, aufheben.

    load_settings() antwortet dann mit den Vorgaben (ein Tippfehler soll die
    Oberfläche nicht zerlegen). Das nächste Speichern schriebe aber genau diese
    Vorgaben über alles, was in der Datei stand.
    """
    try:
        if isinstance(json.loads(SETTINGS_FILE.read_text(encoding="utf-8")), dict):
            return
    except FileNotFoundError:
        return
    except (OSError, ValueError):
        pass
    try:
        from server.geheim import kaputte_aufheben
    except ModuleNotFoundError:
        from geheim import kaputte_aufheben
    if not kaputte_aufheben(SETTINGS_FILE):
        raise RuntimeError("settings.json ist nicht lesbar und ließ sich nicht sichern")


def apply_patch(patch: dict) -> dict:
    """Teil-Update: was nicht mitkommt, bleibt wie es war."""
    # Ohne Umgebung: CONSTRUCT_TEAM=1 (Prüfstand) landete sonst beim nächsten
    # Speichern dauerhaft in settings.json.
    cur = load_settings(_umgebung=False)
    if patch.get("theme") in THEMES:
        cur["theme"] = patch["theme"]
    if patch.get("font") in FONTS:
        cur["font"] = patch["font"]
    if patch.get("lang") in LANGS:
        cur["lang"] = patch["lang"]
    h = patch.get("hermes") or {}
    if "home" in h:
        cur["hermes"]["home"] = str(h.get("home") or "").strip()[:400]
    av = patch.get("avatars") or {}
    for who in ("user", "assistant"):
        if who in av:
            cur["avatars"][who] = _clean_image(av[who])
    names = patch.get("names") or {}
    if "user" in names:
        cur["names"]["user"] = _clean_name(names["user"])
    if "assistant" in names:
        cur["names"]["assistant"] = _clean_name(
            names["assistant"], DEFAULT_SETTINGS["names"]["assistant"])
    for k, v in (patch.get("tiles") or {}).items():
        if k in OPTIONAL_TILES:
            cur["tiles"][k] = bool(v)
    bg = patch.get("background") or {}
    if bg.get("mode") in BG_MODES:
        cur["background"]["mode"] = bg["mode"]
    if "image" in bg:
        cur["background"]["image"] = _clean_image(bg["image"])
    if "dim" in bg:
        try:
            cur["background"]["dim"] = max(0, min(100, int(bg["dim"])))
        except Exception:
            pass
    up = patch.get("updates") or {}
    if "auto" in up:
        cur["updates"]["auto"] = bool(up["auto"])
    if "construct" in up:
        cur["updates"]["construct"] = bool(up["construct"])
    if "interval_h" in up:
        try:
            cur["updates"]["interval_h"] = max(0, min(720, int(up["interval_h"])))
        except Exception:
            pass
    _clean_tts(patch.get("tts") or {}, cur["tts"])
    _clean_extras(patch, cur)
    _kaputte_einstellungen_aufheben()
    tmp = SETTINGS_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(cur, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(SETTINGS_FILE)
    return _env(json.loads(json.dumps(cur)))


# ---------- Persona ----------
# SOUL.md beschreibt den Charakter des Assistenten, USER.md was er über den
# Nutzer weiß. Beide gehören zur Installation und stehen in .gitignore —
# sonst würde ein `git pull` die eigene Persona überschreiben. Im Repository
# liegt nur SOUL.default.md als Vorlage.
PERSONA_FILES = {
    "soul": (BASE_DIR / "SOUL.md", BASE_DIR / "SOUL.default.md"),
    "user": (BASE_DIR / "USER.md", None),
    # Eigene Persona nur für lokale Modelle (Ollama) — zum Spielen,
    # ohne Cody anzufassen. Leer = dieselbe Persona wie Cody.
    "lokal": (BASE_DIR / "SOUL.lokal.md", None),
}
# Englische Vorlage daneben: wer mit "en" startet, bekommt einen Cody, der
# Englisch spricht. Gilt nur fürs ERSTE Anlegen — eine vorhandene SOUL.md
# gehört dem Nutzer und wird beim Sprachwechsel nicht überschrieben.
SOUL_TEMPLATE_EN = BASE_DIR / "SOUL.default.en.md"
MAX_PERSONA = 64_000     # großzügig, aber kein unbegrenzter Systemprompt


def persona_read(which: str) -> str:
    live, template = PERSONA_FILES[which]
    try:
        return live.read_text(encoding="utf-8", errors="replace")
    except FileNotFoundError:
        pass
    if template is not None:
        if which == "soul" and lang() == "en" and SOUL_TEMPLATE_EN.is_file():
            template = SOUL_TEMPLATE_EN
        try:
            txt = template.read_text(encoding="utf-8", errors="replace")
            live.write_text(txt, encoding="utf-8")   # beim ersten Mal anlegen
            return txt
        except Exception:
            pass
    return ""


def persona_write(which: str, text: str) -> str:
    live, _ = PERSONA_FILES[which]
    text = str(text or "")[:MAX_PERSONA]
    tmp = live.with_suffix(live.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(live)
    return text


# ---------- Sprache ----------
def lang() -> str:
    # Umgebungsvariable sticht die Datei — wie bei den Namen unten.
    env = os.environ.get("CONSTRUCT_LANG", "").strip().lower()
    return env if env in LANGS else load_settings().get("lang", "en")


def L(de: str, en: str) -> str:
    """Text in der eingestellten Sprache — für alles, was ans Modell geht.
    Ein deutscher Hinweis im Prompt zieht die Antwort sonst ins Deutsche."""
    return en if lang() == "en" else de


# ---------- Namen ----------
# Umgebungsvariablen stechen die Datei: praktisch für Server-Installationen,
# die ohne Oberfläche eingerichtet werden.
def user_name() -> str:
    """Wie der Assistent den Nutzer anspricht."""
    return (os.environ.get("CONSTRUCT_USER", "").strip()
            or load_settings()["names"]["user"] or L("der Nutzer", "the user"))


def assistant_name() -> str:
    """Wie der Assistent selbst heißt. CONSTRUCT ist der Ort, er die Person."""
    return (os.environ.get("CONSTRUCT_ASSISTANT", "").strip()
            or load_settings()["names"]["assistant"]
            or DEFAULT_SETTINGS["names"]["assistant"])
