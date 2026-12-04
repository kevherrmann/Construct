"""Dateien mit Geheimnissen (Schlüssel, Kennwörter, Tokens) nur für das eigene Konto.

Unter Linux/macOS heißt das chmod 600. Unter Windows wirkt chmod nur auf den
Schreibschutz: die Datei erbt die Zugriffsliste ihres Ordners, und auf einem
zweiten Laufwerk (D:\\) dürfen dort meist alle angemeldeten Benutzer lesen und
ändern. Darum dort eine eigene Zugriffsliste, die nur das eigene Konto kennt.
"""
import functools
import getpass
import os
import subprocess
from pathlib import Path

_OHNE_FENSTER = 0x08000000      # CREATE_NO_WINDOW: kein aufblitzendes Konsolenfenster


@functools.lru_cache(maxsize=1)
def _konto() -> str:
    """Das eigene Konto für icacls, am liebsten als SID ("*S-1-5-21-…").

    Der Name allein ist unsicher: über SSH meldet USERDOMAIN etwa "WORKGROUP",
    das Konto heißt aber RECHNER\\name. whoami /user liefert die SID in jeder
    Sprache gleich."""
    try:
        r = subprocess.run(["whoami", "/user", "/fo", "csv", "/nh"], capture_output=True, text=True,
                           timeout=15, creationflags=_OHNE_FENSTER)
        sid = r.stdout.strip().split(",")[-1].strip('"')
        if sid.startswith("S-1-"):
            return f"*{sid}"
    except (OSError, subprocess.SubprocessError):
        pass
    return os.environ.get("USERNAME") or getpass.getuser()


def nur_fuer_mich(p: Path) -> None:
    """Nur das eigene Konto darf die Datei lesen und schreiben.

    Unter Linux/macOS wirft ein Fehler wie chmod selbst (OSError). Unter Windows
    ist icacls nur ein Zusatzschutz: scheitert es, bleibt die Datei, wie sie war,
    statt den Vorgang (Schlüssel speichern) abzubrechen."""
    if os.name != "nt":
        Path(p).chmod(0o600)
        return
    try:
        # /inheritance:r wirft die geerbten Einträge raus, /grant:r ersetzt statt zu ergänzen.
        subprocess.run(["icacls", str(p), "/inheritance:r", "/grant:r", f"{_konto()}:F"],
                       capture_output=True, timeout=15, creationflags=_OHNE_FENSTER)
    except (OSError, subprocess.SubprocessError):
        pass


def alte_abschliessen(dateien) -> None:
    """Beim Start, nur Windows: Geheimnis-Dateien aus Fassungen vor 8.16.0 nachträglich
    abschließen. Sonst bekämen sie die eigene Zugriffsliste erst beim nächsten Speichern,
    und ein API-Key, den man nie wieder anfasst, bliebe für alle lesbar."""
    if os.name != "nt":
        return
    for p in dateien:
        if Path(p).is_file():
            nur_fuer_mich(p)


def kaputte_aufheben(p: Path) -> bool:
    """Eine Datei, die sich nicht mehr lesen lässt, neben sich als `<name>.kaputt` aufheben.

    Konten, Einstellungen und Session-Namen werden als Ganzes neu geschrieben. Wer
    eine beschädigte Datei (Tippfehler beim Bearbeiten von Hand, halb geschrieben)
    wie eine fehlende behandelt, überschreibt sie beim nächsten Speichern mit fast
    nichts, und fünf Mail-Konten samt Kennwörtern sind weg. Darum vorher die Kopie.

    True: es ist nichts verloren (Kopie liegt da, oder es gab nichts aufzuheben).
    False: die Kopie ging nicht; dann darf das Original nicht überschrieben werden.
    """
    p = Path(p)
    try:
        data = p.read_bytes()
    except FileNotFoundError:
        return True
    except OSError:
        return False
    if not data.strip():
        return True
    ziel = p.with_name(p.name + ".kaputt")
    try:
        if ziel.is_file() and ziel.read_bytes() == data:
            return True
        ziel.write_bytes(data)
        nur_fuer_mich(ziel)
    except OSError:
        return False
    print(f"[daten] {p.name} ist nicht lesbar; Kopie liegt in {ziel.name}", flush=True)
    return True
