"""Reine Wartezeiten von laufender Arbeit in Werkzeugen unterscheiden."""
import re
import time


# ---------- Nur am Warten? ----------
# Eine Nachricht, die per Enter in den laufenden Zug geht, liest claude erst am
# Ende des laufenden Werkzeugs. Wartet das Werkzeug nur (CI beobachten, auf einen
# Download warten), kam Kevins Nachricht erst nach Minuten an. Dann bricht
# einwerfen() das Warten ab wie Strg+Enter. Echte Arbeit (Build, Tests, ein
# Skript) läuft weiter fertig, dort könnte ein Abbruch etwas halb liegen lassen.

# Eine Schleife, die zwischen zwei Versuchen schläft ...
_SCHLAF_SCHLEIFE = re.compile(r"\b(?:for|while|until)\b[\s\S]*?\bdo\b[\s\S]*?\bsleep\s+\d")
# ... und endet, sobald es so weit ist. Ohne break/until ist es eher eine
# gedrosselte Stapelarbeit (für jede Datei hochladen, eine Sekunde Pause).
_ENDET_VON_SELBST = re.compile(r"\bbreak\b|\buntil\b")
# `sleep 90 && python3 …`: wartet nur, solange der Schlaf noch läuft.
_ERST_SCHLAFEN = re.compile(r"^(?:\s*cd\s+[^;&|]+?\s*(?:&&|;))*\s*sleep\s+(\d+(?:\.\d+)?)\s*(?:$|&&|;)")


# Auch eine while-Bedingung kann das Warten beenden, ganz ohne break.
# Nur bekannte Abfragen, ein reiner Schlaf als Rumpf und lesende Folgekommandos.
_WARTESCHLEIFE = re.compile(
    r"(?:cd[ \t]+[\w./~-]+\s*(?:;|&&)\s*)?"
    r"(?:\w+=\$\(\(\s*SECONDS\s*\+\s*\d+\s*\)\)\s*;\s*)?"
    r"while\s+(?:pgrep\s+[^;&|<>`$()\n]+|kill\s+-0\s+\d+|"
    r"\[\s+\$SECONDS\s+-lt\s+(?:\$\w+|\d+)\s+\])"
    r"\s*(?:2?>\s*/dev/null\s*)?;\s*do\s+sleep\s+\d+(?:\.\d+)?[smhd]?\s*;\s*done\b"
)


def _reine_pause(befehl: str) -> bool:
    if re.fullmatch(r"(?:wait(?:\s+\d+)*|sleep\s+\d+(?:\.\d+)?[smhd]?)", befehl):
        return True
    loop = _WARTESCHLEIFE.match(befehl)
    if not loop:
        return False
    rest = befehl[loop.end():].strip()
    if not rest or rest == ";":
        return True
    if not rest.startswith(";"):
        return False
    return all(re.fullmatch(r"(?:cat|tail|head|echo|grep|wc)\b[\w ./~:'\"^-]*", part.strip())
               for part in rest[1:].rstrip(";").split("|"))


def _wartet(name, eingabe, seit) -> bool:
    if not isinstance(eingabe, dict):
        return False
    if name.endswith("__computer"):
        return eingabe.get("action") == "wait"          # Chrome: ein paar Sekunden still
    if name != "Bash":
        return False
    befehl = str(eingabe.get("command") or "")
    if _reine_pause(befehl.strip()):
        return True
    if _SCHLAF_SCHLEIFE.search(befehl) and _ENDET_VON_SELBST.search(befehl):
        return True
    m = _ERST_SCHLAFEN.match(befehl)
    return bool(m) and time.monotonic() - seit < float(m.group(1))
