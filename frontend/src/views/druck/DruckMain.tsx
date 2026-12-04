import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import i18n from 'i18next'
import {
  dateiUrl,
  useDruckAktionen,
  useDruckStatus,
  useErgebnis,
  useModelle,
  useQuelle,
  type Ergebnis,
  type ModellInfo,
} from '@/api/druck'
import { setzeBeigabe } from '@/lib/chat/beigabe'
import { ChatView } from '../chat/ChatView'
import { zustand } from './format'
import { useDruckAnsicht, type Reiter } from './store'
import s from './Druck.module.css'

const Ansicht3D = lazy(() => import('./Ansicht3D'))

// Deutsche Namen der Prüfungen von forma-print (Quelltext für i18n).
const PRUEFUNG: Record<string, string> = {
  build_volume: 'Bauraum',
  bed_adhesion: 'Haftung',
  bridges: 'Brücken',
  overhangs: 'Überhänge',
  wall_thickness: 'Wandstärke',
  watertight: 'Dicht',
  floating_islands: 'Schwebende Teile',
  clearance: 'Abstände',
  material_and_swaps: 'Farbwechsel',
}

const zahl = (v: number | undefined | null, stellen = 0) =>
  v == null || !Number.isFinite(v)
    ? '–'
    : v.toLocaleString(i18n.language === 'en' ? 'en' : 'de', {
        maximumFractionDigits: stellen,
        minimumFractionDigits: stellen,
      })

const dauer = (min: number | undefined) => {
  if (min == null || !Number.isFinite(min)) return '–'
  const h = Math.floor(min / 60)
  const m = Math.round(min % 60)
  return h ? `${h} h ${m} min` : `${m} min`
}

export function DruckMain() {
  const { t } = useTranslation()
  const st = useDruckStatus()
  const { data: modelle = [] } = useModelle()
  const {
    offen,
    oeffne,
    reiter,
    setReiter,
    drucker,
    material,
    setDrucker,
    setMaterial,
    draht,
    setDraht,
  } = useDruckAnsicht()
  const info = modelle.find((m) => m.name === offen)
  const ergebnis = useErgebnis(offen, info?.gebaut ?? null).data ?? null
  const act = useDruckAktionen()
  const [meldung, setMeldung] = useState('')

  // Nachrichten aus dieser Ansicht nennen dem Assistenten das offene Modell.
  useEffect(() => setzeBeigabe(() => (offen ? { druck: offen } : null)), [offen])

  // Gelöschtes oder umbenanntes Modell: nicht ins Leere zeigen.
  useEffect(() => {
    if (offen && modelle.length && !info) oeffne(null)
  }, [offen, modelle.length, info, oeffne])

  const druckerId = drucker || st.data?.drucker || ''
  const materialId = material || st.data?.material || 'PLA'

  const bauen = (name = offen) => {
    if (!name || act.bauen.isPending) return
    setMeldung('')
    act.bauen.mutate(
      { name, drucker: druckerId, material: materialId },
      { onError: (e) => setMeldung((e as Error).message) },
    )
  }

  // Selbst bauen, wenn sich die Datei geändert hat (der Assistent schreibt sie im
  // Chat). Kurz warten: baut er gleich selbst, ist es danach nicht mehr veraltet.
  const bautRef = useRef(false)
  useEffect(() => {
    bautRef.current = act.bauen.isPending
  }, [act.bauen.isPending])
  const braucht = !!info && st.data?.forma_print === true && (info.gebaut == null || info.veraltet)
  useEffect(() => {
    if (!braucht || !info) return
    const h = setTimeout(() => !bautRef.current && bauen(info.name), 2500)
    return () => clearTimeout(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [braucht, info?.name, info?.geaendert])

  if (st.data && !st.data.forma_print) return <Einrichten forma={st.data.forma} />

  const profil = st.data?.profile
  const bett = profil?.drucker.find((d) => d.id === (ergebnis?.drucker || druckerId))?.bauraum

  return (
    <div className={s.huelle}>
      <div className={s.druck}>
        <div className={s.links}>
          {!info ? (
            <Willkommen />
          ) : (
            <>
              <div className={s.kopf}>
                <div className={s.titel}>
                  <span className={`${s.ampel} ${s[zustand(info)]}`} />
                  <span className={s.modellName}>{info.name}</span>
                  <Abzeichen info={info} ergebnis={ergebnis} bauen={act.bauen.isPending} />
                </div>
                <div className={s.werkzeuge}>
                  <select
                    className={s.wahl}
                    value={druckerId}
                    onChange={(e) => setDrucker(e.target.value)}
                    title={t('Drucker')}
                  >
                    {!profil?.drucker.some((d) => d.id === druckerId) && (
                      <option value={druckerId}>{druckerId || t('Vorgabe')}</option>
                    )}
                    {profil?.drucker.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                  <select
                    className={s.wahl}
                    value={materialId}
                    onChange={(e) => setMaterial(e.target.value)}
                    title={t('Material')}
                  >
                    {profil?.materialien.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={s.knopf}
                    disabled={act.bauen.isPending}
                    onClick={() => bauen()}
                  >
                    {act.bauen.isPending ? t('Baut …') : `▶ ${t('Bauen')}`}
                  </button>
                  <button
                    type="button"
                    className={s.knopf}
                    disabled={act.exportieren.isPending || !!ergebnis?.fehler}
                    title={t('Als 3MF neben das Modell legen, auf dem Bett ausgerichtet')}
                    onClick={() =>
                      act.exportieren.mutate(
                        { name: info.name, art: '3mf', drucker: druckerId, material: materialId },
                        {
                          onSuccess: (r) =>
                            setMeldung(
                              `${t('Exportiert')}: ${r.name} (${zahl(r.groesse / 1024)} KB)`,
                            ),
                          onError: (e) => setMeldung((e as Error).message),
                        },
                      )
                    }
                  >
                    ⤓ 3MF
                  </button>
                  <button
                    type="button"
                    className={s.knopf}
                    disabled={act.exportieren.isPending || !!ergebnis?.fehler}
                    onClick={() =>
                      act.exportieren.mutate(
                        { name: info.name, art: 'stl', drucker: druckerId, material: materialId },
                        {
                          onSuccess: (r) => setMeldung(`${t('Exportiert')}: ${r.name}`),
                          onError: (e) => setMeldung((e as Error).message),
                        },
                      )
                    }
                  >
                    ⤓ STL
                  </button>
                  <SlicerKnopf name={info.name} art={info.art} onMeldung={setMeldung} />
                </div>
              </div>
              {meldung && <div className={s.meldung}>{meldung}</div>}

              <div className={s.reiter}>
                {(
                  [
                    ['ansicht', t('3D')],
                    ['code', t('Code')],
                    ['stellen', t('Problemstellen')],
                  ] as [Reiter, string][]
                )
                  .filter(([k]) => k !== 'code' || info.art === 'forma')
                  .map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      className={`${s.reiterKnopf} ${reiter === k ? s.an : ''}`}
                      onClick={() => setReiter(k)}
                    >
                      {label}
                    </button>
                  ))}
                {reiter === 'ansicht' && (
                  <label className={s.schalter}>
                    <input
                      type="checkbox"
                      checked={draht}
                      onChange={(e) => setDraht(e.target.checked)}
                    />
                    {t('Drahtgitter')}
                  </label>
                )}
              </div>

              <div className={s.buehne}>
                {reiter === 'code' && info.art === 'forma' ? (
                  <Code
                    key={info.name}
                    name={info.name}
                    stand={info.geaendert}
                    onGespeichert={() => bauen(info.name)}
                  />
                ) : reiter === 'stellen' ? (
                  ergebnis?.dateien.heatmap ? (
                    <img
                      className={s.bild}
                      src={dateiUrl(info.name, 'heatmap', ergebnis.zeit)}
                      alt={t('Problemstellen')}
                    />
                  ) : (
                    <div className={s.leer}>{t('Noch keine Auswertung')}</div>
                  )
                ) : ergebnis?.dateien.modell ? (
                  <Suspense fallback={<div className={s.leer}>{t('Lädt …')}</div>}>
                    <Ansicht3D
                      url={dateiUrl(info.name, 'modell', ergebnis.zeit)}
                      bett={bett}
                      groesseMm={ergebnis.pruefung?.werte.size_mm}
                      draht={draht}
                    />
                  </Suspense>
                ) : (
                  <div className={s.leer}>
                    {act.bauen.isPending
                      ? t('Baut …')
                      : ergebnis?.fehler
                        ? ''
                        : t('Noch nicht gebaut')}
                  </div>
                )}
              </div>

              {ergebnis && <Auswertung e={ergebnis} />}
            </>
          )}
        </div>
        <aside className={s.chat} data-scroll>
          <ChatView />
        </aside>
      </div>
    </div>
  )
}

function Abzeichen({
  info,
  ergebnis,
  bauen,
}: {
  info: ModellInfo
  ergebnis: Ergebnis | null
  bauen: boolean
}) {
  const { t } = useTranslation()
  if (bauen) return <span className={`${s.abzeichen} ${s.alt}`}>{t('BAUT')}</span>
  if (!ergebnis) return <span className={`${s.abzeichen} ${s.offen}`}>{t('UNGEBAUT')}</span>
  if (ergebnis.fehler) return <span className={`${s.abzeichen} ${s.fehler}`}>{t('FEHLER')}</span>
  if (info.veraltet) return <span className={`${s.abzeichen} ${s.alt}`}>{t('VERALTET')}</span>
  return ergebnis.druckbar ? (
    <span className={`${s.abzeichen} ${s.gut}`}>{t('DRUCKBAR')}</span>
  ) : (
    <span className={`${s.abzeichen} ${s.warn}`}>{t('PROBLEME')}</span>
  )
}

function Auswertung({ e }: { e: Ergebnis }) {
  const { t } = useTranslation()
  const [roh, setRoh] = useState(false)
  if (e.fehler)
    return (
      <div className={s.baufehler}>
        <div className={s.abschnitt}>{t('FEHLER BEIM BAUEN')}</div>
        <pre>{e.fehler}</pre>
        <div className={s.tipp}>{t('Frag mich im Chat, ich sehe mir die Zeile an.')}</div>
      </div>
    )
  const p = e.pruefung
  const w = p?.werte ?? {}
  const einheit = p?.einheit
  return (
    <div className={s.auswertung}>
      {einheit?.inferred && einheit.source_unit !== 'mm' && (
        <div className={s.meldung}>
          {t('Einheit geraten')} ({einheit.source_unit}).{' '}
          {t('Schreib units("mm") an den Anfang der Datei.')}
        </div>
      )}
      <div className={s.werte}>
        <Wert
          k={t('Größe')}
          v={w.size_mm ? `${w.size_mm.map((x) => zahl(x, 1)).join(' × ')} mm` : '–'}
        />
        <Wert k={t('Gewicht')} v={`${zahl(w.total_mass_g, 1)} g`} />
        <Wert k={t('Druckzeit')} v={dauer(w.total_time_min)} />
        <Wert k={t('Farbwechsel')} v={`${zahl(w.ams_swap_count)}`} />
        {!!w.purge_mass_g && <Wert k={t('Spülabfall')} v={`${zahl(w.purge_mass_g, 1)} g`} />}
        {w.min_wall_measured_mm != null && (
          <Wert k={t('Dünnste Wand')} v={`${zahl(w.min_wall_measured_mm, 2)} mm`} />
        )}
      </div>
      {p && (
        <div className={s.checks}>
          {Object.entries(p.checks).map(([k, v]) => (
            <span
              key={k}
              className={`${s.check} ${v === 'pass' ? s.gut : v === 'warn' ? s.warn : s.fehler}`}
            >
              {v === 'pass' ? '✓' : v === 'warn' ? '!' : '✗'} {t(PRUEFUNG[k] ?? k)}
            </span>
          ))}
        </div>
      )}
      {!!p?.probleme.length && (
        <div className={s.probleme}>
          {p.probleme.map((g) => (
            <div
              key={g.pruefung}
              className={`${s.problem} ${g.stufe === 'Critical' ? s.kritisch : ''}`}
            >
              <div className={s.problemKopf}>
                <span>{t(PRUEFUNG[g.pruefung] ?? g.pruefung)}</span>
                <span className={s.zahl}>
                  {g.stufe === 'Critical' ? t('kritisch') : t('Hinweis')} · {g.anzahl}×
                </span>
              </div>
              {g.meldungen.map((m, i) => (
                <div key={i} className={s.problemText}>
                  {m}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
      {!!p?.hinweise?.length && (
        <div className={s.probleme}>
          {p.hinweise.map((x, i) => (
            <div key={i} className={s.problemText}>
              ℹ {x}
            </div>
          ))}
        </div>
      )}
      {!!e.bau?.warnungen.length && (
        <div className={s.probleme}>
          {e.bau.warnungen.map((x, i) => (
            <div key={i} className={s.problemText}>
              ⚠ {x}
            </div>
          ))}
        </div>
      )}
      {e.bau?.text && (
        <>
          <button type="button" className={s.gruppe} onClick={() => setRoh(!roh)}>
            {roh ? '▾' : '▸'} {t('Ausgabe von forma')}
          </button>
          {roh && <pre className={s.roh}>{e.bau.text}</pre>}
        </>
      )}
    </div>
  )
}

const Wert = ({ k, v }: { k: string; v: string }) => (
  <div className={s.wert}>
    <div className={s.wertK}>{k}</div>
    <div className={s.wertV}>{v}</div>
  </div>
)

/** Quelltext der .forma-Datei. Strg+S speichert und baut. */
function Code({
  name,
  stand,
  onGespeichert,
}: {
  name: string
  stand: number
  onGespeichert: () => void
}) {
  const { t } = useTranslation()
  const q = useQuelle(name, stand)
  const act = useDruckAktionen()
  // null = unverändert: zeigt immer die Datei, auch wenn der Assistent sie gerade
  // geändert hat. Erst Tippen hält eine eigene Fassung fest.
  const [text, setText] = useState<string | null>(null)
  const [fehler, setFehler] = useState('')
  const geaendert = text !== null && text !== q.data?.text

  const speichern = async () => {
    if (text === null) return
    setFehler('')
    try {
      await act.speichern.mutateAsync({ name, text })
      setText(null)
      onGespeichert()
    } catch (e) {
      setFehler((e as Error).message)
    }
  }

  return (
    <div className={s.code}>
      <textarea
        className={s.codeFeld}
        spellCheck={false}
        wrap="off"
        value={text ?? q.data?.text ?? ''}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault()
            void speichern()
          }
        }}
      />
      <div className={s.codeLeiste}>
        <span className={s.zahl}>
          {geaendert ? t('Ungespeichert') : t('Gespeichert')} · {t('Strg+S speichert und baut')}
        </span>
        {fehler && <span className={s.fehlerKlein}>{fehler}</span>}
        <button
          type="button"
          className={s.knopf}
          disabled={!geaendert}
          onClick={() => void speichern()}
        >
          {t('Speichern und bauen')}
        </button>
      </div>
    </div>
  )
}

function SlicerKnopf({
  name,
  art,
  onMeldung,
}: {
  name: string
  art: string
  onMeldung: (m: string) => void
}) {
  const { t } = useTranslation()
  const act = useDruckAktionen()
  const oeffnen = async () => {
    try {
      // Eine .forma-Datei kennt kein Slicer: erst als 3MF daneben legen.
      const ziel =
        art === 'forma' ? (await act.exportieren.mutateAsync({ name, art: '3mf' })).name : name
      const r = await act.slicer.mutateAsync(ziel)
      onMeldung(
        `${t('Im Slicer geöffnet')} (${r.slicer}). ${t('Als Projekt öffnen, nicht importieren.')}`,
      )
    } catch (e) {
      onMeldung((e as Error).message)
    }
  }
  return (
    <button
      type="button"
      className={s.knopf}
      disabled={act.slicer.isPending || act.exportieren.isPending}
      onClick={() => void oeffnen()}
    >
      ⧉ {t('Slicer')}
    </button>
  )
}

function Willkommen() {
  const { t } = useTranslation()
  return (
    <div className={s.willkommen}>
      <div className={s.abschnitt}>{t('3D-DRUCK')}</div>
      <p>
        {t(
          'Beschreib mir im Chat rechts, was du drucken willst, mit Maßen. Ich schreibe das Modell, baue es, prüfe es für deinen Drucker und behebe, was nicht druckbar ist.',
        )}
      </p>
      <p>
        {t(
          'Links wählst du ein Modell aus dem Druckordner. STL, OBJ und GLB aus anderen Quellen lassen sich hier ebenfalls prüfen.',
        )}
      </p>
    </div>
  )
}

function Einrichten({ forma }: { forma: boolean }) {
  const { t } = useTranslation()
  return (
    <div className={s.willkommen}>
      <div className={s.abschnitt}>{t('3D-DRUCK EINRICHTEN')}</div>
      <p>
        {forma
          ? t('forma ist da, aber forma-print fehlt.')
          : t('Die Programme forma und forma-print fehlen.')}{' '}
        {t(
          'Sie stehen unter GPL und werden darum nicht mitgeliefert. Gebaut mit Rust (cargo build --release -p forma-cli -p forma-print), dann beide nach ~/.local/bin legen. Die Kachel findet sie danach von selbst.',
        )}
      </p>
    </div>
  )
}
