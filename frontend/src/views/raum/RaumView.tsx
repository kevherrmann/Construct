import { useTranslation } from 'react-i18next'
import { useSessions } from '@/api/chat'
import { useProviders } from '@/api/providers'
import { Composer } from '@/components/chat/Composer'
import type { PickerName } from '@/components/chat/Pickers'
import { baseName } from '@/lib/format'
import { MODES, modelInfo } from '@/lib/chat/models'
import { useFx } from '@/lib/fx'
import { useChat } from '@/stores/chat'
import { useSettings } from '@/stores/settings'
import { useUi } from '@/stores/ui'
import { usePersonal } from '@/views/personal/store'
import raumBild from './assets/raum.webp'
import geraeteBild from './assets/werkbank-geraete.webp'
import klemmbrettBild from './assets/klemmbrett.webp'
import kastenBild from './assets/kasten.webp'
import postkorbBild from './assets/postkorb.webp'
import lochwandBild from './assets/lochwand.webp'
import wandkalenderBild from './assets/wandkalender.webp'
import steckfeldBild from './assets/steckfeld.webp'
import { BueroHologramme, HoloSchicht } from './Hologramme'
import { useRaumKlang } from './useRaumKlang'
import { Fernseher } from './Fernseher'
import { RegalSchild, WandBild, WandBinaeruhr, WandKontingent } from './Raumdetails'
import { Besucher, Buero } from './Buero'
import { BRUST_PODEST, BRUST_WERKBANK } from './hologrammeDaten'
import { weltTransform } from './kamera'
import { Leitlinie, RaumPanel, Weiss } from './Projektion'
import { RaumFigur } from './RaumFigur'
import { FokusSchleier, Unschaerfe } from './RaumFokus'
import { FIGUR_PODEST, FIGUR_WERKBANK, platz } from './raumGeometrie'
import { RaumKopf } from './RaumKopf'
import { useRaumAntwort } from './useRaumAntwort'
import { useRaumFiguren } from './useRaumFiguren'
import { useRaumKamera } from './useRaumKamera'
import {
  FIGUR,
  KLEMMBRETT,
  STATIONEN,
  KASTEN,
  LOCHWAND,
  POSTKORB,
  STECKFELD,
  WANDKALENDER,
  WERKBANK,
  stationDa,
  type Ansicht,
  type StationId,
} from './stationen'
import s from './Raum.module.css'

// Picker der Eingabe (/model, /mode …) → passende Station im Raum.
const PICKER_ANSICHT: Record<PickerName, Ansicht> = {
  folder: 'projekte',
  mode: 'ausruestung',
  model: 'ausruestung',
  effort: 'ausruestung',
}

/** Der Construct-Raum: dieselbe Arbeit wie im Chat, als Raum statt als Text. */
export function RaumView() {
  const { t } = useTranslation()
  const assistant = useSettings((st) => st.boot.assistant)
  const workspace = useSettings((st) => st.boot.workspace)
  const conv = useChat((st) => st.active())
  const folder = useChat((st) => st.folder)
  const mode = useChat((st) => st.mode)
  const providers = useProviders()
  const setRaum = useUi((st) => st.setRaum)
  // Effekte aus (⚙ → Aussehen oder mxfx=off): keine Videos, nur Standbilder mit Überblendung.
  const fx = useFx()
  const videoAn = fx !== 'off'
  const schein = fx !== 'full'
  const {
    lage,
    figur,
    pose,
    amWerk,
    buero,
    stuhlWeg,
    besucht,
    team,
    holos,
    holoStellung,
    holoAmWerk,
    helferAn,
  } = useRaumFiguren(conv)
  const {
    ansicht,
    setAnsicht,
    schliessen,
    fokus,
    setFokus,
    form,
    fokussieren,
    tauchen,
    vorhang,
    setVorhang,
    tauchFarbe,
    eintauchen,
    welt,
    weichAusser,
    weltGroesse,
    auftritt,
    kompakt,
    kamera,
    flaeche,
  } = useRaumKamera(amWerk || !!buero?.werk)
  const { status, wartet, blase, blaseZu, blaseUmschalten, zeigePunkte, rechts, live } =
    useRaumAntwort({
      assistant,
      conv,
      lage,
      team,
      buero,
      amWerk,
      besucht,
      holoAmWerk,
      kompakt,
      setAnsicht,
    })
  // Getippt wird hörbar, wer auch immer an der Werkbank steht: du oder ein Mitarbeiter.
  useRaumKlang({ ansicht, fokus, tauchen, amWerk: amWerk || !!buero?.werk })
  // Abgeschaltete Kacheln gibt es auch im Raum nicht: weder Objekt noch Station.
  const tiles = useSettings((st) => st.settings.tiles)
  const da = (id: StationId) => stationDa(id, tiles)

  // Schilder der Stationen zeigen, was gerade eingestellt ist.
  const model = conv?.model ?? ''
  const modelName = t(modelInfo(model, providers.data ?? [])?.l ?? 'Modell')
  const modusName = t((MODES.find((m) => m.v === mode) ?? MODES[0]).l.replace(/^\S+\s/, ''))
  // Projekt: das der Session, sonst der Ordner für die nächste neue.
  const projekt = baseName((conv?.sessionId ? conv.cwd : null) ?? folder ?? workspace)
  // Archiv: welche Session gerade offen ist (neue ohne ID: noch ohne Titel).
  const sessions = useSessions()
  const sessionTitel = conv?.sessionId
    ? (sessions.data?.sessions.find((x) => x.id === conv.sessionId)?.title ?? '')
    : ''
  const hinweis = (st: (typeof STATIONEN)[number]) =>
    st.id === 'regal'
      ? projekt || t(st.hint)
      : st.id === 'pult'
        ? `${modelName} · ${modusName}`
        : st.id === 'firma' && wartet
          ? `⏸ ${t('wartet auf dich')}: ${wartet.titel}`
          : st.id === 'archiv'
            ? conv?.sessionId
              ? t('Offen: {t}', { t: sessionTitel || t('diese Session') })
              : t('Offen: neue Session')
            : t(st.hint)

  const panel =
    ansicht && auftritt ? (
      <RaumPanel
        key={ansicht}
        ansicht={ansicht}
        auftritt={auftritt}
        kompakt={kompakt}
        sessionTitel={sessionTitel}
        schliessen={schliessen}
      />
    ) : null
  return (
    <div className={`${s.raum} ${ansicht ? s.raumFokus : ''}`}>
      <RaumKopf ansicht={ansicht} setAnsicht={setAnsicht} />
      <div className={s.zuKlein}>
        <p>{t('Der Raum braucht einen größeren Bildschirm.')}</p>
        <button type="button" className={s.knopf} onClick={() => setRaum(false)}>
          ▤ {t('Zur Chat-Ansicht')}
        </button>
      </div>
      <div className={s.flaeche} ref={flaeche}>
        <div className={s.buehne}>
          <div className={s.fenster}>
            <div
              ref={welt}
              className={`${s.welt} ${ansicht ? s.weltFokus : ''} ${tauchen === 'rein' ? s.weltRein : ''} ${tauchen === 'raus' ? s.weltSofort : ''}`}
              style={{ transform: weltTransform(kamera) }}
              onClick={() => ansicht && schliessen()}
            >
              <img className={s.bild} src={raumBild} alt="" draggable={false} />
              {/* Monitor und Tastatur gehören fest zur Werkbank. */}
              <img
                className={s.ebene}
                style={platz(WERKBANK)}
                src={geraeteBild}
                alt=""
                draggable={false}
              />
              <img
                className={s.ebene}
                style={platz(KLEMMBRETT)}
                src={klemmbrettBild}
                alt=""
                draggable={false}
              />
              {!schein && <Unschaerfe id={form} an={!!fokus && !ansicht} />}
              <Fernseher welt={weltGroesse} voll={!!tauchen} weich={weichAusser('monitore')} />
              <WandBinaeruhr welt={weltGroesse} weich={weichAusser('uhr')} />
              <WandKontingent welt={weltGroesse} weich={weichAusser('uhr')} />
              {!da('steckfeld') && <WandBild welt={weltGroesse} weich={!!fokus && !ansicht} />}
              {(
                [
                  ['werkzeug', LOCHWAND, lochwandBild, s.wandWeich],
                  ['kalender', WANDKALENDER, wandkalenderBild, s.wandWeich],
                  ['steckfeld', STECKFELD, steckfeldBild, s.wandWeich],
                  ['tafel', KASTEN, kastenBild, s.kastenWeich],
                  ['postfach', POSTKORB, postkorbBild, s.kastenWeich],
                ] as const
              ).map(
                ([id, ort, bild, weich]) =>
                  da(id) && (
                    <img
                      key={id}
                      className={`${s.ebene} ${weichAusser(id) ? weich : ''}`}
                      style={platz(ort)}
                      src={bild}
                      alt=""
                      draggable={false}
                    />
                  ),
              )}
              {buero && (
                <>
                  <Buero
                    stand={buero}
                    stuhlWeg={stuhlWeg}
                    weich={weichAusser('firma')}
                    onOeffnen={(slug) => {
                      usePersonal.getState().zeigeAkte(slug)
                      setFokus(null)
                      setAnsicht('personal')
                    }}
                    onFokus={(an) => fokussieren('firma', an)}
                  />
                  {buero.besuch && (
                    <Besucher
                      besuch={buero.besuch}
                      stand={buero}
                      bild={figur.posen.idle}
                      reden={figur.reden}
                      podest={FIGUR}
                    />
                  )}
                </>
              )}
              <RegalSchild name={projekt} welt={weltGroesse} weich={weichAusser('regal')} />
              <RaumFigur
                figur={figur}
                pose={pose}
                besucht={besucht}
                videoAn={videoAn}
                live={lage.live}
                assistant={assistant}
              />
              <HoloSchicht
                holos={holos}
                stellungen={holoStellung}
                bilder={{
                  idle: figur.posen.idle,
                  lesen: figur.posen.lesen,
                  werkbank: figur.werkbank,
                }}
                ziel={amWerk ? BRUST_WERKBANK : BRUST_PODEST}
              />
              {buero && <BueroHologramme stand={buero} />}
              <FokusSchleier id={form} an={!!fokus && !ansicht} schein={schein} />
              {STATIONEN.filter((st) => (st.id !== 'firma' || buero) && da(st.id)).map((st) => {
                const helferTut = helferAn.get(st.id)
                const an = lage.station === st.id || helferTut !== undefined
                const zeigen = () => fokussieren(st.id, true)
                const weg = () => fokussieren(st.id, false)
                return (
                  <button
                    key={st.id}
                    type="button"
                    className={`${s.station} ${an ? s.stationAn : ''} ${st.t < 12 ? s.schildUnten : ''} ${st.form ? s.stationForm : ''}`}
                    style={platz(st)}
                    onClick={() => {
                      setFokus(null)
                      if (st.panel === 'chat') eintauchen()
                      else setAnsicht(st.panel)
                    }}
                    onMouseEnter={zeigen}
                    onMouseLeave={weg}
                    onFocus={zeigen}
                    onBlur={weg}
                    aria-label={t(st.label)}
                  >
                    {/* Klickbar nur die echte Form. Sie sitzt auf einem eigenen Element,
                        sonst schneidet sie das Schild mit ab. */}
                    {st.form && (
                      <span
                        className={s.trefferForm}
                        style={{
                          clipPath: `polygon(${st.form.map(([x, y]) => `${x}% ${y}%`).join(', ')})`,
                        }}
                      />
                    )}
                    <span className={s.schild}>
                      <b>{t(st.label)}</b>
                      <span>
                        {lage.station === st.id && status
                          ? status
                          : helferTut !== undefined
                            ? t('Helfer: {d}', { d: helferTut })
                            : hinweis(st)}
                      </span>
                    </span>
                  </button>
                )
              })}
              <button
                type="button"
                className={s.figurKnopf}
                style={platz(amWerk ? FIGUR_WERKBANK : FIGUR_PODEST)}
                onClick={blaseUmschalten}
                aria-label={blaseZu ? t('Sprechblase zeigen') : t('Sprechblase ausblenden')}
                title={blaseZu ? t('Sprechblase zeigen') : t('Sprechblase ausblenden')}
              />
              {zeigePunkte && (
                <button
                  type="button"
                  className={`${s.denkpunkte} ${rechts ? s.denkpunkteWerk : ''} ${live ? s.denkpunkteLive : ''}`}
                  onClick={blaseUmschalten}
                  aria-label={t('Sprechblase zeigen')}
                >
                  <i />
                  <i />
                  <i />
                </button>
              )}
              {!kompakt && blase}
            </div>
            {!kompakt && auftritt?.seite && <Weiss auftritt={auftritt} />}
          </div>
          {!kompakt && panel && auftritt?.seite && (
            <>
              <Leitlinie auftritt={auftritt} />
              {panel}
            </>
          )}
        </div>
      </div>
      {kompakt && !ansicht && blase}
      {kompakt && panel}
      <div className={s.sprechzeile}>
        <Composer raum onPicker={(p) => setAnsicht(PICKER_ANSICHT[p])} />
      </div>
      {(tauchen === 'rein' || vorhang) && (
        <div
          className={`${s.tauchen} ${tauchen === 'rein' ? s.tauchenRein : s.tauchenRaus}`}
          style={{ background: tauchFarbe }}
          onAnimationEnd={() => tauchen !== 'rein' && setVorhang(false)}
        />
      )}
    </div>
  )
}
