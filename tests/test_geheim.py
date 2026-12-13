"""Geheimnis-Dateien nur für das eigene Konto (server/geheim.py)."""
import json

import pytest

from conftest import nur_fuer_mich_lesbar

from server.geheim import nur_fuer_mich


def test_datei_ist_danach_nur_fuer_mich(tmp_path):
    p = tmp_path / "schluessel.json"
    p.write_text('{"key": "sk-geheim"}', encoding="utf-8")
    p.chmod(0o644)
    assert not nur_fuer_mich_lesbar(p)       # vorher: auch für andere lesbar
    nur_fuer_mich(p)
    assert nur_fuer_mich_lesbar(p)
    # Lesen und überschreiben muss der Besitzer weiterhin können
    p.write_text('{"key": "sk-neu"}', encoding="utf-8")
    assert "sk-neu" in p.read_text(encoding="utf-8")


def test_rechte_ueberleben_das_atomare_ersetzen(tmp_path):
    # So speichern llm.py, mail.py & Co.: tmp schreiben, abschließen, umbenennen
    ziel = tmp_path / "konto.json"
    ziel.write_text("alt", encoding="utf-8")
    tmp = ziel.with_suffix(".json.tmp")
    tmp.write_text("neu", encoding="utf-8")
    nur_fuer_mich(tmp)
    tmp.replace(ziel)
    assert nur_fuer_mich_lesbar(ziel) and ziel.read_text(encoding="utf-8") == "neu"


def test_alte_dateien_werden_beim_start_abgeschlossen(tmp_path, monkeypatch):
    import os
    from server import geheim
    alt = tmp_path / ".llm-config.json"
    alt.write_text("{}", encoding="utf-8")
    alt.chmod(0o644)
    fehlt = tmp_path / ".telegram.json"
    geheim.alte_abschliessen([alt, fehlt])     # fehlende Dateien stören nicht
    if os.name == "nt":
        assert nur_fuer_mich_lesbar(alt)
    else:
        # Unter Linux/macOS war chmod 600 schon immer da: nichts anfassen
        assert not nur_fuer_mich_lesbar(alt)
    assert not fehlt.exists()


# ---------- Beschädigte Daten-Dateien nicht überschreiben ----------
KONTEN = '{"accounts": [{"email": "a@gmx.de", "password": "geheim"}, {"email": "b@gmx.de"}]}'


def test_kaputte_konten_datei_wird_aufgehoben_statt_geleert(tmp_path, monkeypatch):
    """Ein Komma zu viel beim Bearbeiten von Hand: früher schrieb der nächste
    Aufruf eine leere Liste über alle Konten samt Kennwörtern."""
    from server import mail

    f = tmp_path / ".mail-accounts.json"
    monkeypatch.setattr(mail, "ACC_FILE", f)
    kaputt = KONTEN[:-2] + ",]}"
    f.write_text(kaputt, encoding="utf-8")

    assert mail.load_accounts() == []
    assert f.read_text(encoding="utf-8") == kaputt          # Lesen schreibt nichts
    kopie = tmp_path / ".mail-accounts.json.kaputt"
    assert kopie.read_text(encoding="utf-8") == kaputt

    mail._update_account("neu@gmx.de", password="x")        # Speichern darf, die Kopie bleibt
    assert [a["email"] for a in mail.load_accounts()] == ["neu@gmx.de"]
    assert kopie.read_text(encoding="utf-8") == kaputt


def test_konten_datei_fehlt_oder_ist_heil(tmp_path, monkeypatch):
    from server import mail

    f = tmp_path / ".mail-accounts.json"
    monkeypatch.setattr(mail, "ACC_FILE", f)
    assert mail.load_accounts() == []                       # fehlt: Vorgabe anlegen
    assert f.is_file()
    f.write_text(KONTEN, encoding="utf-8")
    mail.delete_account("b@gmx.de")
    assert [a["email"] for a in mail.load_accounts()] == ["a@gmx.de"]
    assert not (tmp_path / ".mail-accounts.json.kaputt").exists()


def test_konten_bleiben_wenn_nicht_einmal_die_kopie_geht(tmp_path, monkeypatch):
    import pytest
    from server import mail

    f = tmp_path / ".mail-accounts.json"
    monkeypatch.setattr(mail, "ACC_FILE", f)
    f.write_text("{kaputt", encoding="utf-8")
    monkeypatch.setattr(mail, "kaputte_aufheben", lambda p: False)
    with pytest.raises(RuntimeError):
        mail._update_account("neu@gmx.de", password="x")
    assert f.read_text(encoding="utf-8") == "{kaputt"


def test_kaputte_einstellungen_werden_vor_dem_speichern_aufgehoben(tmp_path, monkeypatch):
    from server import config

    f = tmp_path / "settings.json"
    monkeypatch.setattr(config, "SETTINGS_FILE", f)
    f.write_text('{"theme": "matrix", "lang": "de",}', encoding="utf-8")
    config.apply_patch({"lang": "en"})
    assert json.loads(f.read_text(encoding="utf-8"))["lang"] == "en"
    assert (tmp_path / "settings.json.kaputt").read_text(encoding="utf-8") == '{"theme": "matrix", "lang": "de",}'
    # Eine heile Datei bekommt keine Kopie.
    (tmp_path / "settings.json.kaputt").unlink()
    config.apply_patch({"lang": "de"})
    assert not (tmp_path / "settings.json.kaputt").exists()


def test_kaputte_session_namen_werden_aufgehoben(tmp_path, monkeypatch):
    from server import sessions

    f = tmp_path / "sessions_meta.json"
    monkeypatch.setattr(sessions, "SESS_META", f)
    assert sessions.load_meta() == {}                        # fehlt: nichts aufzuheben
    assert not list(tmp_path.iterdir())
    f.write_text('{"names": {"abc": "Steuer 2026"}', encoding="utf-8")
    with pytest.raises(ValueError):
        sessions.update_meta("x", archived=True)
    assert "Steuer 2026" in f.read_text(encoding="utf-8")
    assert "Steuer 2026" in (tmp_path / "sessions_meta.json.kaputt").read_text(encoding="utf-8")
