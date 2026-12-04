"""
mail.py — E-Mail-Modul für Matrix Chat (Cody).

IMAP zum Abrufen / Löschen / Markieren, SMTP zum Senden:
  - GMX und Gmail per Passwort (Gmail: App-Passwort, 2FA nötig)
  - Hotmail/Outlook per OAuth2-Device-Flow, weil Microsoft Passwort-IMAP für
    Privatkonten im Sept. 2024 abgeschaltet hat.

Kategorien sind rein LOKAL (mail_meta.json) — die Mail-Server sehen davon
nichts. Löschen passiert dagegen RICHTIG auf dem Server (→ Papierkorb).

Zugangsdaten liegen in .mail-accounts.json (Dotfile, chmod 600) — Dotfiles
sind über /api/file ohnehin tabu.
"""
import base64
import email
import email.utils
import imaplib
import json
import mimetypes
import os
import re
import smtplib
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from email.header import decode_header
from email.message import EmailMessage
from pathlib import Path

try:
    from server.geheim import kaputte_aufheben, nur_fuer_mich
except ModuleNotFoundError:     # direkt als Skript gestartet (python server/mail.py …)
    from geheim import kaputte_aufheben, nur_fuer_mich

# Liegt in server/ — Daten und Einstellungen bleiben im Projektordner darüber.
BASE_DIR = Path(__file__).resolve().parent.parent
ACC_FILE = BASE_DIR / ".mail-accounts.json"
META_FILE = BASE_DIR / "mail_meta.json"
ATTACH_DIR = BASE_DIR / "mail_attach"       # Anhänge zum VERSENDEN (nicht web-gemountet)
ATTACH_DIR.mkdir(exist_ok=True)

_LOCK = threading.Lock()


class MailError(Exception):
    pass


# ---------- Anbieter ----------
# Jeder Anbieter: Anmeldeart plus IMAP/SMTP als (Host, Port, Verschlüsselung).
# "SSL" = TLS ab dem ersten Byte (993/465), "STARTTLS" = erst Klartext, dann
# TLS (143/587). Unverschlüsselt gibt es nicht — da ginge das Passwort im
# Klartext übers Netz.
GOOGLE_HINT = ("Google-Konto → Sicherheit → 2-Faktor aktivieren → „App-Passwörter“ → neues "
               "App-Passwort (16 Zeichen) erzeugen und hier eintragen (NICHT das normale Passwort).")
PROVIDERS = {
    "gmx": {
        "name": "GMX", "auth": "password",
        "imap": ("imap.gmx.net", 993, "SSL"), "smtp": ("mail.gmx.net", 587, "STARTTLS"),
        "hint": "GMX-Webmail → Einstellungen → POP3/IMAP → „Zugriff erlauben“ aktivieren. Dann hier das normale GMX-Passwort eintragen.",
    },
    "gmail": {
        "name": "Gmail", "auth": "password",
        "imap": ("imap.gmail.com", 993, "SSL"), "smtp": ("smtp.gmail.com", 587, "STARTTLS"),
        "hint": GOOGLE_HINT,
    },
    "workspace": {
        "name": "Google Workspace", "kind": "gmail", "auth": "password",
        "imap": ("imap.gmail.com", 993, "SSL"), "smtp": ("smtp.gmail.com", 587, "STARTTLS"),
        "hint": GOOGLE_HINT + " Gibt es den Punkt „App-Passwörter“ nicht, hat der Workspace-Admin "
                "sie gesperrt: admin.google.com → Sicherheit → Zugriffs- und Datenkontrolle.",
    },
    "outlook": {
        "name": "Outlook/Hotmail", "auth": "oauth", "tenant": "consumers",
        "imap": ("outlook.office365.com", 993, "SSL"), "smtp": ("smtp-mail.outlook.com", 587, "STARTTLS"),
        "hint": "Microsoft erlaubt kein Passwort-IMAP mehr — einfach auf MICROSOFT-LOGIN klicken und den angezeigten Code auf der Microsoft-Seite eingeben.",
    },
    "m365": {
        "name": "Microsoft 365", "kind": "outlook", "auth": "oauth", "tenant": "organizations",
        "imap": ("outlook.office365.com", 993, "SSL"), "smtp": ("smtp.office365.com", 587, "STARTTLS"),
        "hint": "Firmenkonto bei Microsoft 365 — auf MICROSOFT-LOGIN klicken und den Code eingeben. "
                "Meldet Microsoft „Administratorgenehmigung erforderlich“, muss der Admin der Firma "
                "den Zugriff (App „Thunderbird“) einmal erlauben.",
    },
}
_DOMAINS = {
    "gmx.de": "gmx", "gmx.net": "gmx", "gmx.at": "gmx", "gmx.ch": "gmx",
    "gmail.com": "gmail", "googlemail.com": "gmail",
    "hotmail.com": "outlook", "hotmail.de": "outlook", "outlook.com": "outlook",
    "outlook.de": "outlook", "live.com": "outlook", "live.de": "outlook", "msn.com": "outlook",
}

# Eigene Domains (info@firma.de) verraten den Anbieter erst über ihren
# MX-Eintrag. Die großen Hoster stehen hier fest, weil die Thunderbird-Datenbank
# sie über den MX nicht findet; alles andere fragt detect() dort nach.
# Schlüssel: Endung des MX-Hosts. Host None = der MX-Host selbst ist auch der
# IMAP/SMTP-Server (all-inkl, netcup: jede Kundin hat ihren eigenen).
_MX_HOSTS = [
    ("google.com", "workspace"), ("googlemail.com", "workspace"),
    ("mail.protection.outlook.com", "m365"),
    ("ionos.de", ("IONOS", "imap.ionos.de", "smtp.ionos.de")),
    ("kundenserver.de", ("IONOS", "imap.ionos.de", "smtp.ionos.de")),
    ("ionos.com", ("IONOS", "imap.ionos.com", "smtp.ionos.com")),
    ("hostinger.com", ("Hostinger", "imap.hostinger.com", "smtp.hostinger.com")),
    ("rzone.de", ("Strato", "imap.strato.de", "smtp.strato.de")),
    ("kasserver.com", ("all-inkl", None, None)),
    ("netcup.net", ("netcup", None, None)),
]

# Beim ersten Start vorangelegte Konten. Leer: jede Installation traegt ihre
# eigenen Adressen ueber ⚙ → E-Mail-Konten ein (Passwoerter sowieso nur dort).
# Wer immer dieselben Konten will, kann sie hier eintragen — sie landen dann
# aber in der Datei, die mit anderen geteilt wird.
DEFAULT_ACCOUNTS = []


def _domain(addr: str) -> str:
    return (addr or "").rsplit("@", 1)[-1].strip().lower()


def provider_for(addr: str):
    """Anbieter allein aus der Adresse (GMX, Gmail, Hotmail …), ohne Netz."""
    key = _DOMAINS.get(_domain(addr))
    return _named(key) if key else None


def _named(key: str) -> dict:
    p = dict(PROVIDERS[key])
    p.setdefault("kind", key)
    return p


def provider_of(acc: dict):
    """Server-Einstellungen eines Kontos: beim Einrichten erkannte oder von Hand
    eingetragene, sonst (alte Konten) die der bekannten Adress-Endung."""
    srv = acc.get("server")
    if isinstance(srv, dict) and srv.get("imap") and srv.get("smtp"):
        return srv
    return provider_for(acc.get("email", ""))


# ---------- Server erkennen ----------
def _mx_hosts(domain: str) -> list:
    """MX-Hosts nach Priorität. Ohne dnspython (frisch aktualisiert, noch nicht
    neu gestartet) leer — dann bleiben Thunderbird-Datenbank und Handeintrag."""
    try:
        import dns.resolver
    except ImportError:
        return []
    try:
        ans = dns.resolver.resolve(domain, "MX", lifetime=6)
    except Exception:
        return []
    rows = sorted((r.preference, str(r.exchange).rstrip(".").lower()) for r in ans)
    return [h for _, h in rows if h]


def _ends(host: str, suffix: str) -> bool:
    return host == suffix or host.endswith("." + suffix)


def _from_mx(mx: list):
    for host in mx:
        for suffix, what in _MX_HOSTS:
            if not _ends(host, suffix):
                continue
            if isinstance(what, str):
                return _named(what)
            name, imap, smtp = what
            return {
                "name": name, "kind": "custom", "auth": "password",
                "imap": (imap or host, 993, "SSL"), "smtp": (smtp or host, 465, "SSL"),
                "hint": f"Postfach bei {name}: hier das Passwort des Postfachs eintragen.",
            }
    return None


def _http_get(url: str, limit: int = 65536) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": "CONSTRUCT-mail-setup"})
    with urllib.request.urlopen(req, timeout=8) as r:
        return r.read(limit + 1)[:limit]


def _parse_autoconfig(xml: bytes, addr: str):
    """Thunderbird-Autoconfig (ISPDB / autoconfig.<domain>) → Anbieter-Dict.
    Nimmt den ersten verschlüsselten IMAP- und SMTP-Server mit Passwort-Login."""
    import xml.etree.ElementTree as ET
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        return None
    prov = root.find("emailProvider")
    if prov is None:
        return None
    local = addr.split("@", 1)[0]

    def pick(tag, typ):
        found = []
        for s in prov.findall(tag):
            if s.get("type") != typ:
                continue
            sec = (s.findtext("socketType") or "").strip().upper()
            auths = {(a.text or "").strip() for a in s.findall("authentication")}
            if sec not in ("SSL", "STARTTLS") or not auths & {"password-cleartext", "plain"}:
                continue
            try:
                port = int(s.findtext("port") or 0)
            except ValueError:
                continue
            host = (s.findtext("hostname") or "").strip().lower()
            user = (s.findtext("username") or "%EMAILADDRESS%").strip()
            user = (user.replace("%EMAILADDRESS%", addr).replace("%EMAILLOCALPART%", local)
                    .replace("%EMAILDOMAIN%", _domain(addr)))
            if _valid_host(host) and 0 < port < 65536:
                found.append(((sec != "SSL"), host, port, sec, user))
        found.sort(key=lambda f: f[0])       # SSL vor STARTTLS
        return found[0][1:] if found else None

    imap, smtp = pick("incomingServer", "imap"), pick("outgoingServer", "smtp")
    if not imap or not smtp:
        return None
    name = (prov.findtext("displayShortName") or prov.findtext("displayName") or "").strip()
    return {
        "name": name[:40] or _domain(addr), "kind": "custom", "auth": "password",
        "imap": imap[:3], "smtp": smtp[:3],
        "user": imap[3] if imap[3] != addr else "",
        "hint": "Hier das Passwort des Postfachs eintragen.",
    }


def _autoconfig(url: str, addr: str):
    try:
        return _parse_autoconfig(_http_get(url), addr)
    except Exception:
        return None


def _base_domain(host: str) -> str:
    # "mx01.mail.example.co.uk" → grob die letzten zwei Teile; reicht für die
    # Datenbank-Abfrage, die bei Treffern ohnehin nur große Anbieter kennt.
    parts = host.split(".")
    return ".".join(parts[-2:]) if len(parts) >= 2 else host


def detect(addr: str):
    """Wo liegt das Postfach? Reihenfolge:
      1. bekannte Endung (gmx.de, gmail.com …) — ohne Netz
      2. MX-Eintrag eines großen Hosters (Google, Microsoft 365, IONOS …).
         Kommt VOR der Autoconfig der Domain: die zeigt manchmal noch auf den
         Domain-Hoster, obwohl die Mails längst woanders liegen.
      3. Thunderbird-Datenbank für die Domain, dann für den MX
      4. autoconfig.<domain> und /.well-known der Domain
    None = nichts gefunden, dann trägt man die Server von Hand ein."""
    p = provider_for(addr)
    if p:
        return dict(p, source="Adresse")
    dom = _domain(addr)
    mx = _mx_hosts(dom)
    p = _from_mx(mx)
    if p:
        return dict(p, source="MX")
    tries = [f"https://autoconfig.thunderbird.net/v1.1/{dom}"]
    for base in dict.fromkeys(_base_domain(h) for h in mx):
        if base != dom:
            tries.append(f"https://autoconfig.thunderbird.net/v1.1/{base}")
    tries += [f"https://autoconfig.{dom}/mail/config-v1.1.xml",
              f"https://{dom}/.well-known/autoconfig/mail/config-v1.1.xml"]
    for url in tries:
        p = _autoconfig(url, addr)
        if p:
            return dict(p, source="Thunderbird-Datenbank" if "thunderbird.net" in url else "Autoconfig")
    return None


_HOST_RE = re.compile(r"^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$")


def _valid_host(h: str) -> bool:
    return bool(_HOST_RE.match(h or ""))


def manual_server(imap_host: str, imap_port, smtp_host: str, smtp_port, user: str = "") -> dict:
    """Von Hand eingetragene Server. Verschlüsselung folgt dem Port (993/465 =
    SSL, sonst STARTTLS) — die üblichen Kombinationen, ohne extra Auswahl."""
    out = {"name": "Eigener Server", "kind": "custom", "auth": "password", "source": "von Hand",
           "hint": "Server von Hand eingetragen."}
    for key, host, port, ssl_port in (("imap", imap_host, imap_port, 993),
                                      ("smtp", smtp_host, smtp_port, 465)):
        host = (host or "").strip().lower()
        if not _valid_host(host):
            raise MailError(f"Ungültiger {key.upper()}-Server: {host or '(leer)'}")
        try:
            port = int(port or (ssl_port if key == "imap" else 587))
        except (TypeError, ValueError):
            raise MailError(f"Ungültiger {key.upper()}-Port")
        if not 0 < port < 65536:
            raise MailError(f"Ungültiger {key.upper()}-Port")
        out[key] = (host, port, "SSL" if port == ssl_port else "STARTTLS")
    user = (user or "").strip()
    if user:
        out["user"] = user
    return out


# ---------- Konten-Datei ----------
def _konten_lesen():
    """Die Konten aus der Datei; None, wenn es die Datei noch nicht gibt.

    Eine Datei, die da ist, sich aber nicht lesen lässt, ist etwas anderes als
    eine fehlende: früher galt beides gleich, und der nächste Aufruf schrieb eine
    leere Liste darüber (alle Konten mit Kennwörtern weg). Jetzt wird sie vorher
    als .kaputt aufgehoben; geht nicht einmal das, wird gar nicht geschrieben.
    """
    try:
        d = json.loads(ACC_FILE.read_text(encoding="utf-8"))
        accs = d.get("accounts") if isinstance(d, dict) else 0
        if accs is None or isinstance(accs, list):
            return accs or []
        raise ValueError("kein Objekt mit einer Liste accounts")
    except FileNotFoundError:
        return None
    except (OSError, ValueError) as e:
        if not kaputte_aufheben(ACC_FILE):
            raise RuntimeError(f"{ACC_FILE.name} ist nicht lesbar: {e}") from e
        return []


def load_accounts() -> list:
    with _LOCK:
        accs = _konten_lesen()
        if accs is None:
            accs = [{"email": e} for e in DEFAULT_ACCOUNTS]
            _write_accounts(accs)
        return accs


def _write_accounts(accs: list):
    tmp = ACC_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps({"accounts": accs}, ensure_ascii=False, indent=2), encoding="utf-8")
    nur_fuer_mich(tmp)
    tmp.replace(ACC_FILE)


def _update_account(addr: str, **fields):
    with _LOCK:
        accs = _konten_lesen() or []
        for a in accs:
            if a.get("email") == addr:
                a.update(fields)
                break
        else:
            accs.append(dict({"email": addr}, **fields))
        _write_accounts(accs)


def account(addr: str) -> dict:
    for a in load_accounts():
        if a.get("email") == addr:
            return a
    raise MailError(f"Unbekanntes Konto: {addr}")


def _configured(a: dict) -> bool:
    return bool(a.get("password") or a.get("ms_refresh"))


def public_accounts() -> list:
    """Konten OHNE Geheimnisse — fürs Frontend."""
    out = []
    for a in load_accounts():
        p = provider_of(a) or {}
        out.append({
            "email": a["email"],
            "provider": p.get("name", "?"),
            "auth": p.get("auth", "password"),
            "hint": p.get("hint", ""),
            "configured": _configured(a),
            "imap": _hostport(p.get("imap")),
            "smtp": _hostport(p.get("smtp")),
            "source": p.get("source", ""),
        })
    return out


def _hostport(x) -> str:
    return f"{x[0]}:{x[1]}" if x else ""


class NeedServer(MailError):
    """Anbieter nicht erkannt — die Oberfläche blendet dann die Serverfelder ein."""


def save_account(addr: str, password: str = "", server: dict = None) -> dict:
    """Konto anlegen oder Passwort ändern. server = von Hand eingetragene Server
    (imap_host, imap_port, smtp_host, smtp_port, user); ohne sucht detect()
    selbst — aber nur beim ersten Mal, danach bleibt, was einmal gefunden wurde."""
    addr = addr.strip().lower()
    # Die Domain landet in Abfrage-URLs (autoconfig.<domain>) — nur echte Hostnamen.
    if "@" not in addr or " " in addr or not _valid_host(_domain(addr)):
        raise MailError("Keine gültige E-Mail-Adresse")
    fields = {}
    if server:
        fields["server"] = manual_server(server.get("imap_host"), server.get("imap_port"),
                                         server.get("smtp_host"), server.get("smtp_port"),
                                         server.get("user") or "")
    else:
        old = next((a for a in load_accounts() if a.get("email") == addr), None)
        if not old or not provider_of(old):
            p = detect(addr)
            if not p:
                raise NeedServer(f"Für {_domain(addr)} habe ich keine Server-Einstellungen gefunden "
                                 "— bitte IMAP- und SMTP-Server von Hand eintragen.")
            fields["server"] = p
    srv = fields.get("server")
    if srv and _old_kind(addr) != srv.get("kind"):
        fields["ms_refresh"] = ""          # alter Microsoft-Login passt nicht mehr
        _MS_TOKENS.pop(addr, None)
    password = password.strip()     # Copy-Paste-Leerzeichen an den Rändern weg
    if password:                    # leer = altes Passwort behalten
        fields["password"] = password
    _update_account(addr, **fields)
    p = provider_of(account(addr)) or {}
    return {"ok": True, "provider": p.get("name", "?"), "auth": p.get("auth", "password"),
            "source": p.get("source", "")}


def _old_kind(addr: str) -> str:
    for a in load_accounts():
        if a.get("email") == addr:
            return (provider_of(a) or {}).get("kind", "")
    return ""


def delete_account(addr: str) -> dict:
    with _LOCK:
        accs = _konten_lesen() or []
        accs = [a for a in accs if a.get("email") != addr]
        _write_accounts(accs)
    _LIST_CACHE.pop(addr, None)
    return {"ok": True}


# ---------- Microsoft OAuth2 (Device-Flow) ----------
# Öffentliche Client-ID von Thunderbird — bewährt für IMAP/SMTP-OAuth bei
# Privatkonten. Falls Microsoft die mal sperrt: eigene App unter
# portal.azure.com registrieren und hier eintragen.
MS_CLIENT_ID = "9e5f94bc-e8a4-4e73-b8be-63364c29d753"
MS_SCOPE = ("https://outlook.office.com/IMAP.AccessAsUser.All "
            "https://outlook.office.com/SMTP.Send offline_access")
# Privatkonten (Hotmail) laufen über "consumers", Firmenkonten (Microsoft 365)
# über "organizations" — der Token muss beim selben Endpunkt erneuert werden.
MS_URL = "https://login.microsoftonline.com/{tenant}/oauth2/v2.0/{what}"


def _ms_url(acc: dict, what: str) -> str:
    tenant = (provider_of(acc) or {}).get("tenant") or "consumers"
    return MS_URL.format(tenant=tenant, what=what)


_MS_FLOWS = {}    # email -> laufender Device-Flow
_MS_TOKENS = {}   # email -> (access_token, gültig_bis)


def _http_form(url: str, params: dict) -> dict:
    data = urllib.parse.urlencode(params).encode()
    req = urllib.request.Request(url, data=data,
                                 headers={"Content-Type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        try:
            return json.load(e)     # MS packt Fehlerdetails in den Body
        except Exception:
            raise MailError(f"HTTP {e.code} von Microsoft")


def ms_login_start(addr: str) -> dict:
    acc = account(addr)             # muss existieren
    j = _http_form(_ms_url(acc, "devicecode"), {"client_id": MS_CLIENT_ID, "scope": MS_SCOPE})
    if "device_code" not in j:
        raise MailError(j.get("error_description") or j.get("error") or "Device-Flow fehlgeschlagen")
    _MS_FLOWS[addr] = dict(j, token_url=_ms_url(acc, "token"))
    return {"url": j.get("verification_uri") or "https://microsoft.com/devicelogin",
            "code": j.get("user_code", "?")}


def ms_poll(addr: str) -> dict:
    flow = _MS_FLOWS.get(addr)
    if not flow:
        return {"error": "Kein Login aktiv — nochmal auf MICROSOFT-LOGIN klicken."}
    j = _http_form(flow["token_url"], {
        "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
        "client_id": MS_CLIENT_ID, "device_code": flow["device_code"],
    })
    err = j.get("error", "")
    if err in ("authorization_pending", "slow_down"):
        return {"pending": True}
    if j.get("refresh_token"):
        _update_account(addr, ms_refresh=j["refresh_token"])
        _MS_TOKENS[addr] = (j.get("access_token", ""), time.time() + int(j.get("expires_in") or 3600) - 60)
        _MS_FLOWS.pop(addr, None)
        return {"ok": True}
    _MS_FLOWS.pop(addr, None)
    return {"error": j.get("error_description") or err or "Login fehlgeschlagen"}


def _ms_access_token(acc: dict) -> str:
    addr = acc["email"]
    tok, exp = _MS_TOKENS.get(addr, ("", 0))
    if tok and exp > time.time():
        return tok
    if not acc.get("ms_refresh"):
        raise MailError("Microsoft-Login nötig — unter ⚙ Konten verwalten anmelden.")
    j = _http_form(_ms_url(acc, "token"), {
        "grant_type": "refresh_token", "client_id": MS_CLIENT_ID,
        "refresh_token": acc["ms_refresh"], "scope": MS_SCOPE,
    })
    if not j.get("access_token"):
        raise MailError("Microsoft-Token abgelaufen — bitte unter ⚙ Konten neu anmelden. "
                        + (j.get("error_description") or "")[:200])
    if j.get("refresh_token"):
        _update_account(addr, ms_refresh=j["refresh_token"])
    _MS_TOKENS[addr] = (j["access_token"], time.time() + int(j.get("expires_in") or 3600) - 60)
    return j["access_token"]


def _xoauth2(user: str, token: str) -> str:
    return f"user={user}\x01auth=Bearer {token}\x01\x01"


# ---------- Verbindungen ----------
def _login_name(acc: dict, p: dict) -> str:
    return p.get("user") or acc["email"]


def _imap(acc: dict) -> imaplib.IMAP4:
    p = provider_of(acc)
    if not p:
        raise MailError("Unbekannter Anbieter")
    host, port, sec = p["imap"]
    try:
        if sec == "SSL":
            conn = imaplib.IMAP4_SSL(host, port, timeout=25)
        else:
            conn = imaplib.IMAP4(host, port, timeout=25)
            try:
                conn.starttls(ssl.create_default_context())
            except Exception:
                conn.shutdown()
                raise
    except Exception as e:
        raise MailError(f"Keine Verbindung zu {host}:{port}: {e}")
    try:
        if p["auth"] == "oauth" and acc.get("ms_refresh"):
            tok = _ms_access_token(acc)
            conn.authenticate("XOAUTH2", lambda _: _xoauth2(acc["email"], tok).encode())
        elif acc.get("password"):
            conn.login(_login_name(acc, p), acc["password"])
        else:
            raise MailError("Konto nicht eingerichtet (⚙ Konten verwalten)")
    except MailError:
        conn.logout()
        raise
    except Exception as e:
        try:
            conn.logout()
        except Exception:
            pass
        raise MailError(f"Login fehlgeschlagen: {str(e)[:200]}")
    return conn


def _smtp(acc: dict) -> smtplib.SMTP:
    p = provider_of(acc)
    if not p:
        raise MailError("Unbekannter Anbieter")
    host, port, sec = p["smtp"]
    try:
        if sec == "SSL":
            s = smtplib.SMTP_SSL(host, port, timeout=30, context=ssl.create_default_context())
        else:
            s = smtplib.SMTP(host, port, timeout=30)
    except Exception as e:
        raise MailError(f"Keine Verbindung zu {host}:{port}: {e}")
    try:
        s.ehlo()
        if sec != "SSL":
            s.starttls(context=ssl.create_default_context())
            s.ehlo()
        if p["auth"] == "oauth" and acc.get("ms_refresh"):
            tok = _ms_access_token(acc)
            auth = base64.b64encode(_xoauth2(acc["email"], tok).encode()).decode()
            code, resp = s.docmd("AUTH", "XOAUTH2 " + auth)
            if code != 235:
                raise MailError(f"SMTP-OAuth fehlgeschlagen: {resp.decode('utf-8', 'replace')[:200]}")
        elif acc.get("password"):
            s.login(_login_name(acc, p), acc["password"])
        else:
            raise MailError("Konto nicht eingerichtet")
    except MailError:
        s.close()
        raise
    except Exception as e:
        s.close()
        raise MailError(f"SMTP-Login fehlgeschlagen: {str(e)[:200]}")
    return s


def _q(folder: str) -> str:
    return '"' + folder.replace('"', '') + '"'


def _find_special(conn, want: str):
    """Ordner mit SPECIAL-USE-Flag (\\Trash, \\Sent) suchen — GMX/Gmail/Outlook
    liefern die Flags im normalen LIST mit."""
    try:
        typ, data = conn.list()
    except Exception:
        return None
    for line in data or []:
        if isinstance(line, bytes):
            s = line.decode("utf-8", "replace")
        else:
            continue
        m = re.match(r'\((?P<flags>[^)]*)\)\s+"?(?P<sep>[^"]*)"?\s+(?P<name>.+)$', s)
        if m and want.lower() in m.group("flags").lower():
            return m.group("name").strip().strip('"')
    return None


# ---------- Header-Helfer ----------
def dec(s) -> str:
    if not s:
        return ""
    out = ""
    try:
        for txt, enc in decode_header(str(s)):
            if isinstance(txt, bytes):
                out += txt.decode(enc or "utf-8", "replace")
            else:
                out += txt
    except Exception:
        out = str(s)
    return out.strip()


def _msg_ts(m) -> float:
    try:
        return email.utils.parsedate_to_datetime(m.get("Date")).timestamp()
    except Exception:
        return 0


def _msg_key(acc: dict, m, uid: str) -> str:
    """Stabiler Schlüssel für die lokale Kategorie-Zuordnung."""
    mid = (m.get("Message-ID") or "").strip()
    return acc["email"] + "|" + (mid or f"uid:{uid}")


# ---------- Abrufen ----------
_LIST_CACHE = {}          # email -> {"t":…, "msgs":[…]}
LIST_TTL = 120


def _fetch_headers(conn, uids):
    if not uids:
        return {}
    typ, data = conn.uid(
        "fetch", ",".join(uids),
        "(FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)])")
    # imaplib liefert pro Nachricht ein Tupel (Meta, Header-Bytes), oft gefolgt
    # von losen b')'-Stücken — die Meta-Teile fürs FLAGS-Parsen zusammenkleben.
    records = []
    for item in data or []:
        if isinstance(item, tuple):
            records.append([item[0].decode("utf-8", "replace"), item[1]])
        elif isinstance(item, bytes) and records:
            records[-1][0] += " " + item.decode("utf-8", "replace")
    out = {}
    for meta, hdr in records:
        mu = re.search(r"UID (\d+)", meta)
        if not mu:
            continue
        mf = re.search(r"FLAGS \(([^)]*)\)", meta)
        out[mu.group(1)] = (mf.group(1) if mf else "", hdr or b"")
    return out


def list_messages(acc: dict, folder: str = "INBOX", limit: int = 50) -> list:
    conn = _imap(acc)
    try:
        typ, _ = conn.select(_q(folder), readonly=True)
        if typ != "OK":
            raise MailError(f"Ordner {folder} nicht lesbar")
        typ, data = conn.uid("search", None, "ALL")
        uids = [u.decode() for u in (data[0] or b"").split()]
        if limit > 0:
            uids = uids[-limit:]
        # In 500er-Häppchen fetchen — EIN Riesen-FETCH mit tausenden UIDs
        # sprengt sonst die Kommandozeilen-Länge mancher IMAP-Server.
        recs = {}
        for i in range(0, len(uids), 500):
            recs.update(_fetch_headers(conn, uids[i:i + 500]))
        msgs = []
        for uid in uids:
            flags, hdr = recs.get(uid, ("", b""))
            m = email.message_from_bytes(hdr)
            name, addr = email.utils.parseaddr(dec(m.get("From")))
            msgs.append({
                "account": acc["email"], "folder": folder, "uid": uid,
                "key": _msg_key(acc, m, uid),
                "from_name": name or addr, "from_addr": addr,
                "to": dec(m.get("To"))[:300],
                "subject": dec(m.get("Subject")),
                "ts": _msg_ts(m),
                "seen": "\\Seen" in flags,
            })
        return msgs
    finally:
        try:
            conn.logout()
        except Exception:
            pass


def _cached_list(acc: dict, limit: int, force: bool) -> list:
    """limit <= 0 heißt: ALLE Mails. Der Cache darf nur wiederverwendet werden,
    wenn er mindestens so viel abdeckt wie angefragt."""
    ent = _LIST_CACHE.get(acc["email"])
    covers = ent and (ent.get("limit", 50) <= 0 or (limit > 0 and ent.get("limit", 50) >= limit))
    if not force and ent and covers and time.time() - ent["t"] < LIST_TTL:
        return ent["msgs"]
    msgs = list_messages(acc, limit=limit)
    _LIST_CACHE[acc["email"]] = {"t": time.time(), "msgs": msgs, "limit": limit}
    return msgs


def list_all(account_filter: str = "", force: bool = False, limit: int = 50) -> dict:
    accs = [a for a in load_accounts() if _configured(a)]
    if account_filter:
        accs = [a for a in accs if a["email"] == account_filter]
    msgs, errors = [], {}
    if accs:
        with ThreadPoolExecutor(max_workers=min(5, len(accs))) as ex:
            futs = {ex.submit(_cached_list, a, limit, force): a for a in accs}
            for fut, a in futs.items():
                try:
                    msgs.extend(fut.result())
                except MailError as e:
                    errors[a["email"]] = str(e)
                except Exception as e:
                    errors[a["email"]] = f"{type(e).__name__}: {e}"
    assign = load_meta().get("assign", {})
    for m in msgs:
        m["category"] = assign.get(m["key"], "")
    msgs.sort(key=lambda m: m["ts"], reverse=True)
    return {"messages": msgs, "errors": errors}


def test_account(addr: str) -> dict:
    acc = account(addr)
    conn = _imap(acc)
    try:
        typ, data = conn.select('"INBOX"', readonly=True)
        n = int(data[0]) if typ == "OK" and data and data[0] else 0
        return {"ok": True, "inbox": n}
    finally:
        try:
            conn.logout()
        except Exception:
            pass


# ---------- Einzelne Nachricht ----------
def _part_text(part) -> str:
    b = part.get_payload(decode=True) or b""
    return b.decode(part.get_content_charset() or "utf-8", "replace")


def _fetch_raw(conn, uid: str) -> bytes:
    typ, data = conn.uid("fetch", uid, "(BODY.PEEK[])")
    for item in data or []:
        if isinstance(item, tuple):
            return item[1]
    raise MailError("Nachricht nicht (mehr) gefunden")


def get_message(addr: str, uid: str, folder: str = "INBOX", mark_seen: bool = True) -> dict:
    acc = account(addr)
    conn = _imap(acc)
    try:
        typ, _ = conn.select(_q(folder), readonly=False)
        if typ != "OK":
            raise MailError(f"Ordner {folder} nicht lesbar")
        msg = email.message_from_bytes(_fetch_raw(conn, uid))
        text, html, atts, cids = "", "", [], {}
        for i, part in enumerate(msg.walk()):
            if part.get_content_maintype() == "multipart":
                continue
            ctype = part.get_content_type()
            fn = part.get_filename()
            disp = (part.get("Content-Disposition") or "").lower()
            cid = (part.get("Content-ID") or "").strip("<>")
            if fn or disp.startswith("attachment"):
                size = len(part.get_payload(decode=True) or b"")
                atts.append({"idx": i, "name": dec(fn) or f"anhang-{i}", "size": size, "mime": ctype})
                # angehängte Bilder mit Content-ID trotzdem inline anzeigen
                if cid and part.get_content_maintype() == "image":
                    b = part.get_payload(decode=True) or b""
                    cids[cid] = f"data:{ctype};base64,{base64.b64encode(b).decode()}"
                continue
            if ctype == "text/plain" and not text:
                text = _part_text(part)
            elif ctype == "text/html" and not html:
                html = _part_text(part)
            elif cid and part.get_content_maintype() == "image":
                b = part.get_payload(decode=True) or b""
                cids[cid] = f"data:{ctype};base64,{base64.b64encode(b).decode()}"
        for cid, uri in cids.items():
            html = html.replace(f"cid:{cid}", uri)
        if mark_seen:
            try:
                conn.uid("store", uid, "+FLAGS", r"(\Seen)")
            except Exception:
                pass
        name, from_addr = email.utils.parseaddr(dec(msg.get("From")))
        return {
            "account": addr, "folder": folder, "uid": uid,
            "key": _msg_key(acc, msg, uid),
            "message_id": (msg.get("Message-ID") or "").strip(),
            "from_name": name, "from_addr": from_addr,
            "to": dec(msg.get("To")), "cc": dec(msg.get("Cc")),
            "subject": dec(msg.get("Subject")), "ts": _msg_ts(msg),
            "text": text, "html": html, "attachments": atts,
        }
    finally:
        try:
            conn.logout()
        except Exception:
            pass


def get_attachment(addr: str, uid: str, idx: int, folder: str = "INBOX"):
    acc = account(addr)
    conn = _imap(acc)
    try:
        typ, _ = conn.select(_q(folder), readonly=True)
        if typ != "OK":
            raise MailError(f"Ordner {folder} nicht lesbar")
        msg = email.message_from_bytes(_fetch_raw(conn, uid))
        for i, part in enumerate(msg.walk()):
            if i == idx:
                data = part.get_payload(decode=True) or b""
                name = dec(part.get_filename()) or f"anhang-{idx}"
                return data, name, part.get_content_type()
        raise MailError("Anhang nicht gefunden")
    finally:
        try:
            conn.logout()
        except Exception:
            pass


# ---------- Aktionen ----------
def set_seen(addr: str, uid: str, seen: bool, folder: str = "INBOX") -> dict:
    acc = account(addr)
    conn = _imap(acc)
    try:
        conn.select(_q(folder), readonly=False)
        conn.uid("store", uid, "+FLAGS" if seen else "-FLAGS", r"(\Seen)")
        _patch_cache(addr, uid, seen=seen)
        return {"ok": True}
    finally:
        try:
            conn.logout()
        except Exception:
            pass


def delete_message(addr: str, uid: str, folder: str = "INBOX") -> dict:
    """Echt löschen: in den Server-Papierkorb verschieben (falls auffindbar),
    sonst \\Deleted + EXPUNGE."""
    acc = account(addr)
    conn = _imap(acc)
    try:
        typ, _ = conn.select(_q(folder), readonly=False)
        if typ != "OK":
            raise MailError(f"Ordner {folder} nicht wählbar")
        trash = _find_special(conn, "\\Trash")
        if trash and trash != folder:
            try:
                conn.uid("copy", uid, _q(trash))
            except Exception:
                pass                # dann eben nur \Deleted + expunge
        conn.uid("store", uid, "+FLAGS", r"(\Deleted)")
        conn.expunge()
        ent = _LIST_CACHE.get(addr)
        if ent:
            ent["msgs"] = [m for m in ent["msgs"] if m["uid"] != uid]
        return {"ok": True}
    finally:
        try:
            conn.logout()
        except Exception:
            pass


def delete_many(items: list) -> dict:
    """Mehrere Mails löschen (→ Server-Papierkorb). items: [{account,uid,folder}].
    Pro Konto+Ordner EINE Verbindung, UIDs in 100er-Batches — sonst würde für
    jede Mail einzeln eingeloggt."""
    groups = {}
    for it in items or []:
        addr = (it.get("account") or "").strip()
        uid = str(it.get("uid") or "").strip()
        if not addr or not uid.isdigit():
            continue
        groups.setdefault((addr, it.get("folder") or "INBOX"), []).append(uid)
    deleted, errors = 0, {}
    for (addr, folder), uids in groups.items():
        try:
            acc = account(addr)
            conn = _imap(acc)
            try:
                typ, _ = conn.select(_q(folder), readonly=False)
                if typ != "OK":
                    raise MailError(f"Ordner {folder} nicht wählbar")
                trash = _find_special(conn, "\\Trash")
                for i in range(0, len(uids), 100):
                    batch = ",".join(uids[i:i + 100])
                    if trash and trash != folder:
                        try:
                            conn.uid("copy", batch, _q(trash))
                        except Exception:
                            pass            # dann eben nur \Deleted + expunge
                    conn.uid("store", batch, "+FLAGS", r"(\Deleted)")
                    conn.expunge()
                    deleted += len(uids[i:i + 100])
                if folder == "INBOX":
                    ent = _LIST_CACHE.get(addr)
                    if ent:
                        gone = set(uids)
                        ent["msgs"] = [m for m in ent["msgs"] if m["uid"] not in gone]
            finally:
                try:
                    conn.logout()
                except Exception:
                    pass
        except MailError as e:
            errors[addr] = str(e)
        except Exception as e:
            errors[addr] = f"{type(e).__name__}: {e}"
    return {"ok": not errors, "deleted": deleted, "errors": errors}


def _patch_cache(addr: str, uid: str, **fields):
    ent = _LIST_CACHE.get(addr)
    if ent:
        for m in ent["msgs"]:
            if m["uid"] == uid:
                m.update(fields)


# ---------- Senden ----------
def _safe_attachments(items) -> list:
    """Nur Dateien aus dem Anhang-/Upload-Ordner zulassen. items: [{path,name}]"""
    roots = [os.path.realpath(str(ATTACH_DIR)), os.path.realpath(str(BASE_DIR / "uploads"))]
    out = []
    for it in items or []:
        p = it.get("path") if isinstance(it, dict) else str(it)
        name = (it.get("name") if isinstance(it, dict) else "") or os.path.basename(p or "")
        rp = os.path.realpath(str(p or ""))
        if any(rp.startswith(r + os.sep) for r in roots) and os.path.isfile(rp):
            out.append((rp, re.sub(r"[\\/\x00-\x1f]", "_", name)[:180] or "anhang"))
    return out


def send_mail(addr: str, to: str, cc: str = "", bcc: str = "", subject: str = "",
              body: str = "", attachments=None, reply_to_id: str = "") -> dict:
    acc = account(addr)
    p = provider_of(acc)
    to, cc, bcc = (to or "").strip(), (cc or "").strip(), (bcc or "").strip()
    rcpt = [a for a in re.split(r"[,;\s]+", f"{to} {cc} {bcc}") if "@" in a]
    if not rcpt:
        raise MailError("Kein (gültiger) Empfänger")

    m = EmailMessage()
    m["From"] = addr
    m["To"] = to
    if cc:
        m["Cc"] = cc
    m["Subject"] = subject or "(kein Betreff)"
    m["Date"] = email.utils.formatdate(localtime=True)
    m["Message-ID"] = email.utils.make_msgid()
    if reply_to_id:
        m["In-Reply-To"] = reply_to_id
        m["References"] = reply_to_id
    m.set_content(body or "")
    for path, name in _safe_attachments(attachments):
        mt = mimetypes.guess_type(name)[0] or "application/octet-stream"
        main, sub = mt.split("/", 1)
        m.add_attachment(Path(path).read_bytes(), maintype=main, subtype=sub, filename=name)

    s = _smtp(acc)
    try:
        s.send_message(m, from_addr=addr, to_addrs=rcpt)
    finally:
        try:
            s.quit()
        except Exception:
            pass

    # Kopie in „Gesendet“ ablegen — Gmail macht das beim SMTP-Versand selbst
    if p.get("kind") != "gmail":
        try:
            conn = _imap(acc)
            try:
                sent = _find_special(conn, "\\Sent")
                if sent:
                    conn.append(_q(sent), "\\Seen",
                                imaplib.Time2Internaldate(time.time()), m.as_bytes())
            finally:
                conn.logout()
        except Exception:
            pass
    return {"ok": True}


# ---------- Kategorien (rein lokal) ----------
DEFAULT_CATS = ["📌 Wichtig", "🧾 Rechnungen", "📰 Newsletter", "👨‍👩‍👧 Privat"]


def load_meta() -> dict:
    try:
        d = json.loads(META_FILE.read_text(encoding="utf-8"))
        if isinstance(d, dict):
            d.setdefault("categories", list(DEFAULT_CATS))
            d.setdefault("assign", {})
            return d
    except Exception:
        pass
    return {"categories": list(DEFAULT_CATS), "assign": {}}


def save_meta(d: dict):
    tmp = META_FILE.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(d, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(META_FILE)


def edit_categories(add: str = "", remove: str = "") -> dict:
    d = load_meta()
    if add:
        add = add.strip()[:40]
        if add and add not in d["categories"]:
            d["categories"].append(add)
    if remove:
        d["categories"] = [c for c in d["categories"] if c != remove]
        d["assign"] = {k: v for k, v in d["assign"].items() if v != remove}
    save_meta(d)
    return {"categories": d["categories"]}


def set_category(key: str, category: str) -> dict:
    d = load_meta()
    if category and category not in d["categories"]:
        raise MailError("Unbekannte Kategorie")
    if category:
        d["assign"][key] = category
    else:
        d["assign"].pop(key, None)
    save_meta(d)
    return {"ok": True}


def set_category_many(keys: list, category: str) -> dict:
    d = load_meta()
    if category and category not in d["categories"]:
        raise MailError("Unbekannte Kategorie")
    for key in keys:
        if not key:
            continue
        if category:
            d["assign"][key] = category
        else:
            d["assign"].pop(key, None)
    save_meta(d)
    return {"ok": True, "count": len([k for k in keys if k])}
