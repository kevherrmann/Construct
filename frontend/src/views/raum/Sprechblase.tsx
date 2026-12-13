import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RichMarkdown } from '@/components/chat/GenUi'
import { abschnitte } from './lage'
import {
  zwischen,
  aufgezogen,
  hoechstens,
  verschoben,
  type BlasenGroesse,
  type BlasenOrt,
  type BlasenRahmen,
  type Kante,
} from './blasenOrt'
import s from './Raum.module.css'

/** Kleinste Blase in Pixeln: Kopf, Fuß und drei Zeilen Text bleiben lesbar. */
const MIN_BLASE = { w: 260, h: 160 }
/** Fläche der Blase ohne eigene Größe (Prozent² des Raums, etwa 34 % × 30 %). */
const VORGABE_FLAECHE = 34 * 30
/** Höhe des Bodenblatts ohne eigene Höhe (Prozent des Raums, wie .blaseUnten). */
const VORGABE_HOEHE_KOMPAKT = 30
/** Höhe der Blase ohne eigene Größe (Prozent des Raums, wie max-height in .blase). */
const VORGABE_HOEHE = 43
/** So lange gedrückt halten, bis die Blase am Text hängt und mitgeht. Wer vorher
 *  zieht, markiert Text (oder scrollt), wie überall. */
const PACKEN_MS = 250
/** Griffe an Kanten und Ecken, unsichtbar wie bei einem Fenster. */
const KANTEN: { k: Kante; cls: string }[] = [
  { k: { x: 0, y: -1 }, cls: 'griffO' },
  { k: { x: 0, y: 1 }, cls: 'griffU' },
  { k: { x: -1, y: 0 }, cls: 'griffL' },
  { k: { x: 1, y: 0 }, cls: 'griffR' },
  { k: { x: -1, y: -1 }, cls: 'griffOL' },
  { k: { x: 1, y: -1 }, cls: 'griffOR' },
  { k: { x: -1, y: 1 }, cls: 'griffUL' },
  { k: { x: 1, y: 1 }, cls: 'griffUR' },
]

/** Sprechblase neben der Figur. Wie Untertitel steht darin immer nur ein
 *  Abschnitt der Antwort — beim Sprechen der jüngste, danach lässt sich mit
 *  ‹ › blättern. Alles am Stück steht im Verlauf. Steht die Figur an der
 *  Werkbank, wandert die Blase nach links. */
export function Sprechblase({
  name,
  farbe,
  status,
  md,
  live,
  rechts,
  team = false,
  eng = false,
  unten = false,
  knopf,
  ort = null,
  onOrt,
  groesse = null,
  onGroesse,
  hoehe = null,
  onHoehe,
  onVerlauf,
  onZu,
}: {
  name: string
  /** Akzentfarbe "r, g, b" (Mitarbeiter); ohne = die des Raums. */
  farbe?: string
  status: string
  md: string
  live: boolean
  rechts: boolean
  /** Ein Mitarbeiter an der Werkbank spricht (eigener, schmaler Platz). */
  team?: boolean
  /** Ein Hologramm tippt an der Werkbank: schmal zwischen Podest und Werkbank. */
  eng?: boolean
  /** Kompakt: als Untertitel über der Sprechzeile statt neben der Figur. */
  unten?: boolean
  /** Beschriftung des Knopfs oben (sonst „☰ Verlauf“). */
  knopf?: string
  /** Selbst hingeschoben (Prozent des Raums); null = Platz neben der Figur. */
  ort?: BlasenOrt | null
  /** Ziehen am Kopf verschiebt, Doppelklick gibt den Platz wieder frei. */
  onOrt?: (o: BlasenOrt | null) => void
  /** Selbst aufgezogen (Prozent des Raums); null = Vorgabe. */
  groesse?: BlasenGroesse | null
  /** Ziehen an Kanten und Ecken ändert die Größe, Doppelklick dort stellt sie zurück. */
  onGroesse?: (g: BlasenGroesse | null) => void
  /** Kompakt: Höhe (Prozent des Raums), bis zu der sie wächst; null = Vorgabe. */
  hoehe?: number | null
  /** Ziehen am Griff oben ändert die Höhe, Doppelklick dort stellt sie zurück. */
  onHoehe?: (h: number | null) => void
  onVerlauf: () => void
  onZu: () => void
}) {
  const { t } = useTranslation()
  // Größer gezogen: mehr Text je Abschnitt, sonst stünde dort nur mehr Weiß.
  const proAbschnitt = Math.round(
    220 *
      Math.max(
        1,
        groesse ? (groesse.w * groesse.h) / VORGABE_FLAECHE : 1,
        hoehe ? hoehe / VORGABE_HOEHE_KOMPAKT : 1,
      ),
  )
  const teile = useMemo(() => abschnitte(md, proAbschnitt), [md, proAbschnitt])
  // null = immer der jüngste Abschnitt; eine Zahl = selbst geblättert
  const [wahl, setWahl] = useState<number | null>(null)
  const letzter = Math.max(0, teile.length - 1)
  const nr = Math.min(wahl ?? letzter, letzter)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (el && live && nr === letzter) el.scrollTop = el.scrollHeight
  }, [md, live, nr, letzter])
  const gehe = (n: number) => setWahl(n >= letzter ? null : Math.max(0, n))
  const blase = useRef<HTMLElement>(null)
  const [ziehen, setZiehen] = useState<BlasenOrt | null>(null)
  // Wo sie gerade steht und wie groß sie ist, in Prozent des Raums (der
  // Elternfläche); jede Bewegung ebenso umrechnen. So stimmt es bei jedem Kamera-Zoom.
  const masse = () => {
    const el = blase.current
    const raum = el?.offsetParent as HTMLElement | null
    if (!el || !raum) return null
    const r = raum.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    const pw = (px: number) => (px / r.width) * 100
    const ph = (px: number) => (px / r.height) * 100
    const start: BlasenRahmen = {
      l: pw(b.left - r.left),
      b: ph(r.bottom - b.bottom),
      w: pw(b.width),
      h: ph(b.height),
    }
    return { r, start, min: { w: pw(MIN_BLASE.w), h: ph(MIN_BLASE.h) }, max: { w: 70, h: 90 } }
  }
  // Verschieben: am Kopf sofort, sonst irgendwo in der Blase nach kurzem Halten.
  // Bewegt sich der Zeiger vorher, markierst du Text oder scrollst, wie gewohnt.
  const zieheLos = (e: React.PointerEvent<HTMLElement>, sofort: boolean) => {
    const ziel = e.target as HTMLElement
    if (!onOrt || e.button !== 0) return
    if (ziel.closest('button, a, input, textarea, select')) return
    // Griff am Rollbalken: der scrollt
    if (ziel.hasAttribute('data-scroll') && e.nativeEvent.offsetX >= ziel.clientWidth) return
    const x0 = e.clientX
    const y0 = e.clientY
    let m: ReturnType<typeof masse> = null
    let jetzt: BlasenOrt | null = null
    const packen = () => {
      m = masse()
      if (!m) return
      jetzt = { l: m.start.l, b: m.start.b }
      setZiehen(jetzt)
      window.getSelection()?.removeAllRanges()
    }
    const uhr = sofort ? undefined : setTimeout(packen, PACKEN_MS)
    const bewegt = (p: PointerEvent) => {
      if (!m) {
        if (Math.hypot(p.clientX - x0, p.clientY - y0) > 5) fertig()
        return
      }
      if (!sofort) window.getSelection()?.removeAllRanges()
      jetzt = verschoben(
        m.start,
        ((p.clientX - x0) / m.r.width) * 100,
        ((p.clientY - y0) / m.r.height) * 100,
        m.start,
      )
      setZiehen(jetzt)
    }
    const fertig = () => {
      clearTimeout(uhr)
      window.removeEventListener('pointermove', bewegt)
      window.removeEventListener('pointerup', fertig)
      window.removeEventListener('pointercancel', fertig)
      if (!m) return
      setZiehen(null)
      if (jetzt && (jetzt.l !== m.start.l || jetzt.b !== m.start.b)) onOrt(jetzt)
    }
    window.addEventListener('pointermove', bewegt)
    window.addEventListener('pointerup', fertig)
    window.addEventListener('pointercancel', fertig)
    if (sofort) {
      packen()
      e.preventDefault()
    }
  }
  // Größe: an jeder Kante und Ecke, die gegenüberliegende bleibt stehen. Links und
  // unten verschiebt das die Blase mit; sonst behält sie ihren Platz bei der Figur.
  // Grenzen in Pixeln (lesbar bleiben), umgerechnet in Prozent des Raums.
  const [spannen, setSpannen] = useState<{ r: BlasenRahmen; ort: boolean } | null>(null)
  const mitOrt = (k: Kante) => !!onOrt && (!!ort || k.x === -1 || k.y === 1)
  const fertigGespannt = (r: BlasenRahmen, k: Kante) => {
    onGroesse?.({ w: r.w, h: r.h })
    if (mitOrt(k)) onOrt?.({ l: r.l, b: r.b })
  }
  const spanneLos = (e: React.PointerEvent<HTMLElement>, k: Kante) => {
    const m = masse()
    if (!onGroesse || !m || e.button !== 0) return
    const x0 = e.clientX
    const y0 = e.clientY
    let jetzt = m.start
    const bewegt = (p: PointerEvent) => {
      jetzt = aufgezogen(
        m.start,
        k,
        ((p.clientX - x0) / m.r.width) * 100,
        ((p.clientY - y0) / m.r.height) * 100,
        m.min,
        m.max,
      )
      setSpannen({ r: jetzt, ort: mitOrt(k) })
    }
    const fertig = () => {
      window.removeEventListener('pointermove', bewegt)
      window.removeEventListener('pointerup', fertig)
      window.removeEventListener('pointercancel', fertig)
      setSpannen(null)
      if (jetzt !== m.start) fertigGespannt(jetzt, k)
    }
    window.addEventListener('pointermove', bewegt)
    window.addEventListener('pointerup', fertig)
    window.addEventListener('pointercancel', fertig)
    e.preventDefault()
    e.stopPropagation()
  }
  const lage = ziehen ?? (spannen?.ort ? spannen.r : ort)
  const gross = spannen?.r ?? groesse
  // Steht sie frei, wächst sie höchstens bis knapp unter die Decke des Raums.
  const hoechsteHoehe = lage && !spannen ? hoechstens(gross?.h ?? VORGABE_HOEHE, lage.b) : null
  // Kompakt: Griff oben in der Mitte wie bei einem Bodenblatt, nur die Höhe.
  const [hoch, setHoch] = useState<number | null>(null)
  const hoehenMasse = () => {
    const el = blase.current
    const raum = el?.offsetParent as HTMLElement | null
    if (!el || !raum) return null
    const r = raum.getBoundingClientRect()
    const b = el.getBoundingClientRect()
    const ph = (px: number) => (px / r.height) * 100
    // Ist die Antwort kürzer als das Minimum, gilt ihre Höhe als Untergrenze: sonst
    // würde Ziehen nach unten das Blatt erst einmal größer machen. Oben bleibt der
    // Kopf des Raums frei (Titel, Knöpfe).
    const start = ph(b.height)
    return { r, start, min: Math.min(start, ph(MIN_BLASE.h)), max: ph(b.bottom - r.top - 64) }
  }
  const hebeLos = (e: React.PointerEvent<HTMLElement>) => {
    const m = hoehenMasse()
    if (!onHoehe || !m || e.button !== 0) return
    const y0 = e.clientY
    let jetzt = m.start
    const bewegt = (p: PointerEvent) => {
      jetzt = zwischen(m.start - ((p.clientY - y0) / m.r.height) * 100, m.min, m.max)
      setHoch(jetzt)
    }
    const fertig = () => {
      window.removeEventListener('pointermove', bewegt)
      window.removeEventListener('pointerup', fertig)
      window.removeEventListener('pointercancel', fertig)
      setHoch(null)
      if (jetzt !== m.start) onHoehe(jetzt)
    }
    window.addEventListener('pointermove', bewegt)
    window.addEventListener('pointerup', fertig)
    window.addEventListener('pointercancel', fertig)
    e.preventDefault()
  }
  const hebeTaste = (e: React.KeyboardEvent<HTMLElement>) => {
    const m = hoehenMasse()
    const schritt = e.key === 'ArrowUp' ? 4 : e.key === 'ArrowDown' ? -4 : 0
    if (!onHoehe || !m || !schritt) return
    e.preventDefault()
    onHoehe(zwischen(m.start + schritt, m.min, m.max))
  }
  const hoeheJetzt = hoch ?? hoehe
  return (
    <section
      ref={blase}
      className={`${s.blase} ${unten ? s.blaseUnten : rechts ? s.blaseLinks : ''} ${team ? s.blaseTeam : ''} ${eng && !unten && !rechts ? s.blaseEng : ''} ${live ? s.blaseLive : ''} ${lage ? s.blaseFrei : ''} ${ziehen || spannen || hoch !== null ? s.blaseZieht : ''} ${ziehen ? s.blaseGepackt : ''} ${onHoehe ? s.blaseHebbar : ''}`}
      style={{
        ...(farbe ? { ['--accent-rgb' as string]: farbe } : {}),
        ...(lage ? { left: `${lage.l}%`, bottom: `${lage.b}%` } : {}),
        // Beim Aufziehen steht die Höhe fest, damit du siehst, wohin; danach ist sie
        // die Grenze, bis zu der die Blase wächst.
        ...(gross
          ? spannen
            ? { width: `${gross.w}%`, height: `${gross.h}%`, maxHeight: 'none' }
            : { width: `${gross.w}%`, maxHeight: `${gross.h}%` }
          : {}),
        ...(hoechsteHoehe !== null ? { maxHeight: `${hoechsteHoehe}%` } : {}),
        // Bodenblatt: bleibt, wo du es hingezogen hast, auch bei kurzer Antwort.
        ...(hoeheJetzt !== null ? { height: `${hoeheJetzt}%`, maxHeight: 'none' } : {}),
      }}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => zieheLos(e, false)}
    >
      <header
        className={`${s.blasenKopf} ${onOrt ? s.blasenGriff : ''}`}
        onPointerDown={(e) => {
          e.stopPropagation()
          zieheLos(e, true)
        }}
        onDoubleClick={(e) => {
          if ((e.target as HTMLElement).closest('button')) return
          onOrt?.(null)
          onGroesse?.(null)
        }}
        title={
          onOrt
            ? t(
                'Ziehen verschiebt die Blase (oder irgendwo gedrückt halten), Doppelklick stellt sie zurück',
              )
            : undefined
        }
      >
        <b>{name}</b>
        {status && <span className={s.status}>{status}</span>}
        <button type="button" className={s.blasenKnopf} onClick={onVerlauf}>
          {knopf ?? `☰ ${t('Verlauf')}`}
        </button>
        <button
          type="button"
          className={s.blasenZu}
          onClick={onZu}
          aria-label={t('Sprechblase schließen')}
          title={t('Sprechblase schließen')}
        >
          ✕
        </button>
      </header>
      {onHoehe && (
        <button
          type="button"
          className={s.blasenHeber}
          onPointerDown={hebeLos}
          onKeyDown={hebeTaste}
          onDoubleClick={() => onHoehe(null)}
          aria-label={t('Höhe der Sprechblase ändern')}
          title={t('Ziehen ändert die Höhe, Doppelklick stellt sie zurück')}
        />
      )}
      {onGroesse &&
        KANTEN.map(({ k, cls }) => (
          <span
            key={cls}
            className={`${s.blasenKante} ${s[cls]}`}
            onPointerDown={(e) => spanneLos(e, k)}
            onDoubleClick={() => onGroesse(null)}
            aria-hidden
          />
        ))}
      {teile.length > 0 && (
        <div ref={ref} className={s.blasenText} data-scroll>
          <RichMarkdown
            key={nr}
            className={s.blasenSeite}
            text={teile[nr] ?? ''}
            streaming={live && nr === letzter}
          />
        </div>
      )}
      {teile.length > 1 && (
        <footer className={s.blasenFuss}>
          <button
            type="button"
            onClick={() => gehe(nr - 1)}
            disabled={nr === 0}
            aria-label={t('Voriger Abschnitt')}
          >
            ‹
          </button>
          {teile.length <= 9 ? (
            <span className={s.punkte}>
              {teile.map((_, i) => (
                <button
                  key={i}
                  type="button"
                  className={i === nr ? s.punktAn : ''}
                  onClick={() => gehe(i)}
                  aria-label={`${i + 1} / ${teile.length}`}
                />
              ))}
            </span>
          ) : (
            <span className={s.seitenzahl}>
              {nr + 1} / {teile.length}
            </span>
          )}
          <button
            type="button"
            onClick={() => gehe(nr + 1)}
            disabled={nr === letzter}
            aria-label={t('Nächster Abschnitt')}
          >
            ›
          </button>
          {wahl !== null && live && (
            <button type="button" className={s.aktuell} onClick={() => setWahl(null)}>
              {t('aktuell')} ›
            </button>
          )}
        </footer>
      )}
    </section>
  )
}
