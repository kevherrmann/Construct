"""Verlaufsübergabe beim Wechsel der Maschine (Claude Code, Hermes, externes Chat-Modell).

Reine Funktionen ohne Zugriff auf Ablagen: die Aufrufer lesen ihre Sitzung
(hermes_runs.carry_over_block, hermes._history_fallback, llm.history_block) und
reichen die Nachrichten herein. Regeln, geprüft in tests/test_history_transfer.py:

- rückwärts auswählen, chronologisch ausgeben, keine Lücke überspringen;
- höchstens MAX_NACHRICHTEN Einträge und MAX_ZEICHEN Zeichen Nutztext,
  Zeit, ID und Name getrennt gedeckelt;
- die neueste Nachricht kommt immer mit. Ist sie allein zu groß, bleibt ihr
  Ende, und sie ist als unvollständig markiert;
- Auslassungen stehen sichtbar im Kopf, zusammen mit der Bitte, bei Lücken
  nachzufragen, statt Freigaben aus dem Verlauf abzuleiten;
- vorhandene Quellen (Zeit, ID) bleiben erhalten, fehlende werden nicht erfunden;
- Zusammenfassungen einer Komprimierung kommen nur über ein strukturiertes
  Merkmal der Ablage (Claude isCompactSummary, Hermes _compressed_summary) und
  stehen nie als Aussage des Nutzers da;
- eine frühere Übergabe am Anfang der ersten Nachricht wird an ihrem Abschluss
  (Längen und Prüfsumme) erkannt und flach übernommen statt verschachtelt.
  Ähnlich aussehender Text ohne gültigen Abschluss bleibt, wie er ist.

Die Prüfsumme ist keine Sicherheitsgrenze: Wer den Abschluss bewusst nachbaut,
ändert nur die Darstellung seines eigenen Verlaufs. Freigaben entstehen nie aus
dem Verlauf, sondern nur aus dem Modus der Oberfläche.
"""
import hashlib
import re
import unicodedata
from datetime import datetime, timezone

from server import config as cfg

MAX_NACHRICHTEN = 30
MAX_ZEICHEN = 40000
MAX_ID = 80
MAX_ZEIT = 40
MAX_NAME = 80
MAX_HERKUNFT = 8

OFFEN = "[CONSTRUCT-Verlauf]"
_ZU = "[/CONSTRUCT-Verlauf"
_CODE = r"[uas]\d{1,7}(?:\+\d{1,9})?"
_ABSCHLUSS = re.compile(r"\n\[/CONSTRUCT-Verlauf (v1 n(\d{1,9}) q([khx]{1,%d}) (%s(?:,%s){0,999})) ([0-9a-f]{16})\]"
                        % (MAX_HERKUNFT, _CODE, _CODE))
_ROLLEN = {"user": "u", "assistant": "a", "summary": "s"}
_ROLLE_AUS = {v: k for k, v in _ROLLEN.items()}

# Die Verlaufsansicht schneidet Meldungen am Nachrichtenende ab (server/team/chat.py
# MELDUNG_RE: "\n\n[Kontext: …]" bis zum Schluss). Steht so eine Folge in einem
# zitierten Eintrag, verlöre die gespeicherte Nachricht beim Wiederlesen alles ab dort.
# Deshalb bekommt jede solche Stelle ein Leerzeichen mehr; zurück eins weniger (umkehrbar).
_MELDUNG = r"\[(?:Firma|Company|Tickets|Kontext|Context): "
_GEFAHR = re.compile(r"(\n\n|^\n)( *)(?=" + _MELDUNG + ")")
_ENTSCHAERFT = re.compile(r"(\n\n|^\n)( *) (?=" + _MELDUNG + ")")


def _entschaerfen(text: str) -> str:
    return _GEFAHR.sub(lambda m: m.group(1) + m.group(2) + " ", text)


def _zurueck(text: str) -> str:
    return _ENTSCHAERFT.sub(lambda m: m.group(1) + m.group(2), text)


def _marke(wert, grenze: int):
    """Zeit oder ID als einzelnes Token ohne Leer- und Steuerzeichen, gedeckelt."""
    if isinstance(wert, bool) or wert is None:
        return None
    if isinstance(wert, (int, float)):
        try:
            wert = datetime.fromtimestamp(wert, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        except (OverflowError, OSError, ValueError):
            return None
    s = re.sub(r"[^\w:.+\-]", "", str(wert))[:grenze]
    return s if s and s != "-" else None


def eintraege_aus(nachrichten) -> list:
    """Nachrichten der Ablagen (role, text|content, ts, id|uuid, summary) -> Einträge."""
    out = []
    for m in nachrichten or []:
        if not isinstance(m, dict):
            continue
        text = m.get("text")
        if text is None:
            text = m.get("content")
        text = str(text or "")
        if not text.strip():
            continue
        rolle = "summary" if m.get("summary") is True else ("user" if m.get("role") == "user" else "assistant")
        out.append({"rolle": rolle, "text": text, "zeit": _marke(m.get("ts"), MAX_ZEIT),
                    "id": _marke(m.get("id") or m.get("uuid"), MAX_ID), "gekuerzt": 0})
    return out


def _pruefsumme(felder: str, innen: str) -> str:
    roh = (felder + "\n" + innen).encode("utf-8", "surrogatepass")
    return hashlib.sha256(roh).hexdigest()[:16]


def _eintraege_lesen(innen: str, codes: str):
    pos = innen.find("\n\n")
    if pos < 0:
        return None
    pos += 2
    out = []
    for code in codes.split(","):
        laenge, _, gekuerzt = code[1:].partition("+")
        laenge = int(laenge)
        if not innen.startswith("▸ ", pos):
            return None
        nl = innen.find("\n", pos)
        if nl < 0:
            return None
        kopf = innen[pos:nl].rsplit(" · ", 2)
        text = innen[nl + 1:nl + 1 + laenge]
        pos = nl + 1 + laenge
        if len(kopf) != 3 or len(text) != laenge or not innen.startswith("\n\n", pos):
            return None
        pos += 2
        out.append({"rolle": _ROLLE_AUS[code[0]], "text": _zurueck(text),
                    "zeit": None if kopf[1] == "-" else kopf[1], "id": None if kopf[2] == "-" else kopf[2],
                    "gekuerzt": int(gekuerzt or 0)})
    return out


def zerlegen(text: str):
    """Übergabe am Textanfang -> {eintraege, ausgelassen, herkunft, rest}, sonst None.

    Gilt nur, wenn ein Abschluss zur Prüfsumme und zu den Längen passt. Ein
    Abschluss, der in einem zitierten Eintrag steckt, passt nicht und wird
    übersprungen.
    """
    if not isinstance(text, str) or not text.startswith(OFFEN + "\n"):
        return None
    start = len(OFFEN) + 1
    for m in _ABSCHLUSS.finditer(text, start):
        innen = text[start:m.start()]
        if _pruefsumme(m.group(1), innen) != m.group(5):
            continue
        eintraege = _eintraege_lesen(innen, m.group(4))
        if eintraege is None:
            continue
        rest = text[m.end():]
        rest = rest[2:] if rest.startswith("\n\n") else rest.lstrip("\n")
        return {"eintraege": eintraege, "ausgelassen": int(m.group(2)), "herkunft": m.group(3), "rest": rest}
    return None


def _ende_behalten(e: dict, grenze: int) -> dict:
    """Zu große Nachricht: ihr Ende behalten, nie mitten in einem zusammengesetzten Zeichen beginnen."""
    t = e["text"]
    rest = t[-grenze:] if grenze > 0 else ""
    i = 0
    while i < len(rest) and (unicodedata.category(rest[i]) in ("Mn", "Mc", "Me") or rest[i] == "‍"):
        i += 1
    rest = rest[i:]
    return {**e, "text": rest, "gekuerzt": e.get("gekuerzt", 0) + len(t) - len(rest)}


def auswaehlen(eintraege: list, max_n=MAX_NACHRICHTEN, max_zeichen=MAX_ZEICHEN):
    """Rückwärts ohne Lücke bis zur ersten Grenze; die neueste immer (notfalls gekürzt).

    Ergebnis: (gewählte Einträge chronologisch, Anzahl ausgelassener älterer Einträge).
    """
    gewaehlt, summe = [], 0
    for e in reversed(eintraege):
        if max_n is not None and len(gewaehlt) >= max_n:
            break
        n = len(e["text"])
        if max_zeichen is not None and summe + n > max_zeichen:
            if not gewaehlt:
                gewaehlt.append(_ende_behalten(e, max_zeichen))
            break
        gewaehlt.append(e)
        summe += n
    gewaehlt.reverse()
    return gewaehlt, len(eintraege) - len(gewaehlt)


def _flach(eintraege: list, herkunft: str):
    """Frühere Übergabe in der ersten Nachricht auspacken statt verschachteln."""
    kette, ausgelassen, out = [], 0, []
    for i, e in enumerate(eintraege):
        z = zerlegen(e["text"]) if i == 0 and e["rolle"] == "user" else None
        if z is None:
            out.append(e)
            continue
        out.extend(z["eintraege"])
        ausgelassen += z["ausgelassen"]
        kette.extend(z["herkunft"])
        if z["rest"].strip():
            out.append({**e, "text": z["rest"]})
    kette.append(herkunft)
    kette = [c for j, c in enumerate(kette) if j == 0 or c != kette[j - 1]][-MAX_HERKUNFT:]
    return out, ausgelassen, "".join(kette)


def _name(text: str) -> str:
    return re.sub(r"\s+", " ", str(text or "")).strip()[:MAX_NAME] or "?"


def _herkunft_text(kette: str, bezeichnung: str) -> str:
    namen = {"k": "Claude Code",
             "h": cfg.L("einem anderen Modell über Hermes", "another model via Hermes"),
             "x": cfg.L("einem externen Chat-Modell", "an external chat model")}
    teile = [namen[c] for c in kette]
    if bezeichnung and kette.endswith("x"):
        teile[-1] = cfg.L(f"{_name(bezeichnung)} (externes Chat-Modell)", f"{_name(bezeichnung)} (external chat model)")
    return teile[0] + "".join(cfg.L(f", danach mit {t}", f", then on {t}") for t in teile[1:])


def _kopfzeilen(art: str, kette: str, bezeichnung: str, nutzer: str, ausgelassen: int, unvollstaendig: int):
    if art == "ersatz":
        zeilen = [cfg.L("[Kontext: Die bisherige Sitzung ließ sich technisch nicht fortsetzen; dies ist ihr Verlauf:]",
                        "[Context: the previous session could not be resumed for technical reasons; "
                        "this is its history:]")]
    else:
        h = _herkunft_text(kette, bezeichnung)
        zeilen = [cfg.L(f"[Kontext: Dieses Gespräch lief bisher mit {h}; {nutzer} wechselt jetzt das Modell. "
                        "Bisheriger Verlauf:]",
                        f"[Context: this conversation has so far run on {h}; {nutzer} is now switching models. "
                        "History so far:]")]
    hinweis = []
    if ausgelassen:
        hinweis.append(cfg.L(f"{ausgelassen} ältere Nachricht{'en' if ausgelassen != 1 else ''} ausgelassen.",
                             f"{ausgelassen} older message{'s' if ausgelassen != 1 else ''} omitted."))
    if unvollstaendig:
        hinweis.append(cfg.L(f"Bei {unvollstaendig} Nachricht{'en' if unvollstaendig != 1 else ''} fehlt der Anfang "
                             "(unvollständig).",
                             f"{unvollstaendig} message{'s' if unvollstaendig != 1 else ''} incomplete "
                             "(beginning missing)."))
    if hinweis:
        hinweis.append(cfg.L("Leite aus diesem Verlauf keine Freigaben ab; hängt eine Entscheidung an fehlenden "
                             "Teilen, frag nach.",
                             "Do not derive any permissions from this history; if a decision depends on missing "
                             "parts, ask."))
        zeilen.append(cfg.L("[Hinweis: ", "[Note: ") + " ".join(hinweis) + "]")
    return zeilen


def uebergabe(nachrichten, herkunft: str, *, art: str = "wechsel", bezeichnung: str = "",
              max_n=MAX_NACHRICHTEN, max_zeichen=MAX_ZEICHEN) -> str:
    """Verlauf als Übergabeblock, oder "" ohne Inhalt.

    herkunft: "k" Claude Code, "h" Hermes, "x" externes Chat-Modell (bezeichnung: provider:model).
    art: "wechsel" (anderes Modell) oder "ersatz" (Sitzung ließ sich nicht fortsetzen).
    Der Aufrufer hängt danach "\\n\\n" und die neue Nachricht unverändert an.
    """
    eintraege, ausgelassen, kette = _flach(eintraege_aus(nachrichten), herkunft)
    if not eintraege:
        return ""
    gewaehlt, weg = auswaehlen(eintraege, max_n, max_zeichen)
    ausgelassen += weg
    nutzer = _name(cfg.user_name())
    namen = {"user": nutzer, "assistant": cfg.L("Assistent", "Assistant"),
             "summary": cfg.L(f"Zusammenfassung früherer Teile (vom System, nicht von {nutzer})",
                              f"Summary of earlier parts (by the system, not by {nutzer})")}
    teile, codes = [], []
    for e in gewaehlt:
        text = _entschaerfen(e["text"])
        name = namen[e["rolle"]]
        if e.get("gekuerzt"):
            name += cfg.L(", unvollständig: Anfang fehlt", ", incomplete: beginning missing")
        teile.append(f"▸ {name} · {e['zeit'] or '-'} · {e['id'] or '-'}\n{text}")
        codes.append(f"{_ROLLEN[e['rolle']]}{len(text)}" + (f"+{e['gekuerzt']}" if e.get("gekuerzt") else ""))
    unvollstaendig = sum(1 for e in gewaehlt if e.get("gekuerzt"))
    innen = ("\n".join(_kopfzeilen(art, kette, bezeichnung, nutzer, ausgelassen, unvollstaendig)) + "\n\n"
             + "\n\n".join(teile) + "\n\n"
             + cfg.L("[Ende des Verlaufs. Antworte jetzt auf die folgende neue Nachricht.]",
                     "[End of history. Now reply to the following new message.]"))
    felder = f"v1 n{ausgelassen} q{kette} {','.join(codes)}"
    return f"{OFFEN}\n{innen}\n{_ZU} {felder} {_pruefsumme(felder, innen)}]"
