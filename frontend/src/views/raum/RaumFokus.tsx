import unscharfBild from './assets/raum-unscharf.webp'
import type { Punkt } from './kamera'
import { BUERO_FORM, FORM, SCHEIN_RAND, VIELECK, type Rechteck, type StationId } from './stationen'
import s from './Raum.module.css'

// Form jeder Station als Maske: beim Überfahren bleibt sie scharf.
const FORM_BILD = import.meta.glob<string>('./assets/form/*.webp', {
  eager: true,
  import: 'default',
})

// Hover-Variante je nach Leistung: Mit voller Optik stellt die Kamera auf das
// Objekt scharf (der Rest wird unscharf). Im Sparmodus (Software-Rendering)
// wäre das zäh — dort bekommt das Objekt nur einen weichen Schein (RaumView: schein).
const SCHEIN_BILD = import.meta.glob<string>('./assets/schein/*.webp', {
  eager: true,
  import: 'default',
})

/** Bild aus form/ bzw. schein/ (die Werkbank heißt dort `werkbank-cody.webp`).
 *  Was nicht im Raumbild gemalt ist (die Binäruhr), hat stattdessen ein Vieleck. */
function bildVon(ordner: 'form' | 'schein', id: StationId) {
  const alle = ordner === 'form' ? FORM_BILD : SCHEIN_BILD
  const datei = alle[`./assets/${ordner}/${id}-cody.webp`] ?? alle[`./assets/${ordner}/${id}.webp`]
  const vieleck = VIELECK[id]
  return datei ?? (vieleck && vieleckBild(vieleck, FORM[id], ordner === 'schein'))
}

/** Vieleck (Prozent der Fläche `f`) als Maskenbild; als Schein weich und mit dem
 *  Rand der Schein-Masken drumherum. */
function vieleckBild(form: readonly Punkt[], f: Rechteck, schein: boolean) {
  const rx = schein ? (SCHEIN_RAND.x / f.w) * 100 : 0
  const ry = schein ? (SCHEIN_RAND.y / f.h) * 100 : 0
  const sx = 100 / (100 + 2 * rx)
  const sy = 100 / (100 + 2 * ry)
  const punkte = form.map(([x, y]) => `${((x + rx) * sx).toFixed(2)},${((y + ry) * sy).toFixed(2)}`)
  const weich = schein ? '<filter id="w"><feGaussianBlur stdDeviation="3"/></filter>' : ''
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none">${weich}` +
    `<polygon points="${punkte.join(' ')}" fill="#fff"${schein ? ' filter="url(#w)"' : ''}/></svg>`
  return `"data:image/svg+xml,${encodeURIComponent(svg)}"`
}

/** Maske „alles außer dieser Station“ für Unschärfe und Schleier. Das Büro hat
 *  keine Form im Raumbild: dort sind es die Schreibtische samt Leuten. */
function ohneStation(id: StationId | null): React.CSSProperties {
  const formen =
    id === 'firma'
      ? BUERO_FORM
      : id && bildVon('form', id)
        ? [{ bild: bildVon('form', id)!, flaeche: FORM[id] }]
        : []
  if (!formen.length) return {}
  // background-position in %: Versatz = (Fläche − Bild) · p
  const lage = ({ l, t, w, h }: Rechteck) =>
    `${w >= 100 ? 0 : (l / (100 - w)) * 100}% ${h >= 100 ? 0 : (t / (100 - h)) * 100}%`
  const m = {
    image: [...formen.map((f) => `url(${f.bild})`), 'linear-gradient(#000 0 0)'].join(', '),
    size: [...formen.map((f) => `${f.flaeche.w}% ${f.flaeche.h}%`), '100% 100%'].join(', '),
    position: [...formen.map((f) => lage(f.flaeche)), '0 0'].join(', '),
  }
  // Jede Form wird aus der vollen Fläche darunter ausgeschnitten (sie überlappen nicht).
  const aus = (op: string) => formen.map(() => op).join(', ')
  return {
    maskImage: m.image,
    maskSize: m.size,
    maskPosition: m.position,
    maskRepeat: 'no-repeat',
    maskComposite: aus('exclude'),
    WebkitMaskImage: m.image,
    WebkitMaskSize: m.size,
    WebkitMaskPosition: m.position,
    WebkitMaskRepeat: 'no-repeat',
    WebkitMaskComposite: aus('xor'),
  }
}

interface FokusProps {
  id: StationId | null
  an: boolean
}

export function Unschaerfe({ id, an }: FokusProps) {
  return (
    <img
      className={`${s.unschaerfe} ${an ? s.fokusAn : ''}`}
      style={ohneStation(id)}
      src={unscharfBild}
      alt=""
      draggable={false}
    />
  )
}

export function FokusSchleier({ id, an, schein }: FokusProps & { schein: boolean }) {
  return schein ? (
    <Schein id={id} an={an} />
  ) : (
    <div className={`${s.fokusSchleier} ${an ? s.fokusAn : ''}`} style={ohneStation(id)} />
  )
}

/** Sparsamer Hover: weicher Schein um das Objekt (nur dessen Fläche). */
function Schein({ id, an }: FokusProps) {
  const bild = id && bildVon('schein', id)
  if (!id || !bild) return null
  const f = FORM[id]
  return (
    <span
      className={`${s.schein} ${an ? s.fokusAn : ''}`}
      style={{
        left: `${f.l - SCHEIN_RAND.x}%`,
        top: `${f.t - SCHEIN_RAND.y}%`,
        width: `${f.w + 2 * SCHEIN_RAND.x}%`,
        height: `${f.h + 2 * SCHEIN_RAND.y}%`,
        maskImage: `url(${bild})`,
        WebkitMaskImage: `url(${bild})`,
      }}
    />
  )
}
