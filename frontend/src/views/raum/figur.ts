import codyIdle from './assets/cody-idle.webp'
import codyDenken from './assets/cody-denken.webp'
import codyLesen from './assets/cody-lesen.webp'
import codyErklaeren from './assets/cody-erklaeren.webp'
import codyWerkbank from './assets/cody-werkbank.webp'
import codyReden from './assets/cody-reden.webp'
import codySitzen from './assets/cody-sitzen.webp'
import type { Clip } from './PoseVideo'
import type { Pose } from './pose'

type PodestPose = Exclude<Pose, 'arbeiten'>
export const POSEN: PodestPose[] = ['idle', 'denken', 'lesen', 'erklaeren', 'sitzen']

export interface Figur {
  /** 'cody' oder 'eigen' (static/figur dieser Installation). */
  name: 'cody' | 'eigen'
  /** 'sitzen' (im Bürostuhl, Leinwand 960 × 1000 statt 760 × 1000, Fußmitte gleich)
   *  ist freiwillig: ohne bleibt die Figur stehen. */
  posen: Record<Exclude<PodestPose, 'sitzen'>, string> & { sitzen?: string }
  /** Figur an der Werkbank (Ausschnitt WERKBANK). */
  werkbank: string
  /** Im Gespräch am Schreibtisch eines Mitarbeiters: seitlich, nach rechts gewandt
   *  (gespiegelt, wenn er links von ihr sitzt). Fehlt sie, steht dort das Standbild. */
  reden?: string
  /** Schleifen je Pose: am Podest im Ausschnitt PODEST_VIDEO, 'arbeiten' an
   *  der Werkbank im Ausschnitt WERKBANK. Fehlt eine, bleibt das Standbild. */
  videos: Partial<Record<Pose, Clip>>
}

// assets/video/<figur>-<pose>.webm|mp4 und <figur>-<pose>-maske.webp
const VIDEO_DATEI = import.meta.glob<string>('./assets/video/*', {
  eager: true,
  import: 'default',
})
function videosVon(datei: (pfad: string) => string | undefined): Figur['videos'] {
  const out: Figur['videos'] = {}
  for (const p of [...POSEN, 'arbeiten'] as const) {
    const d = (endung: string) => datei(`${p}${endung}`)
    const webm = d('.webm')
    const mp4 = d('.mp4')
    const maske = d('-maske.webp')
    if (webm && mp4 && maske) out[p] = { webm, mp4, maske }
  }
  return out
}

// Im Raum steht Cody. Alle Posen liegen auf gleicher Leinwand, Fußpunkt unten
// in der Mitte — ein Wechsel springt nicht.
export const CODY: Figur = {
  name: 'cody',
  posen: {
    idle: codyIdle,
    denken: codyDenken,
    lesen: codyLesen,
    erklaeren: codyErklaeren,
    sitzen: codySitzen,
  },
  werkbank: codyWerkbank,
  reden: codyReden,
  videos: videosVon((d) => VIDEO_DATEI[`./assets/video/cody-${d}`]),
}

/** Eigene Figur einer Installation statt Cody: liegt in static/figur
 *  (gitignored), der Server gibt die Dateiliste beim Start mit. Gleiche
 *  Leinwand wie Cody. Pflicht: idle, denken, lesen, erklaeren, werkbank (.webp).
 *  Freiwillig: reden.webp (im Gespräch am Schreibtisch, seitlich nach rechts),
 *  sitzen.webp (gelangweilt im Bürostuhl, 960 × 1000) und
 *  video/<pose>.webm|mp4 + video/<pose>-maske.webp. Monitor, Tastatur,
 *  unscharfer Raum und die Werkbank-Masken gehören zum Raum und sind für alle Figuren
 *  gleich (frühere Dateien werkbank-geraete, raum-unscharf, form-/schein-werkbank
 *  werden nicht mehr gebraucht). Fehlt etwas Pflicht, bleibt es bei Cody. */
export function eigeneFigur(dateien: string[]): Figur | null {
  const da = new Set(dateien)
  const url = (d: string) => (da.has(d) ? `/static/figur/${d}` : undefined)
  const bild = (n: string) => url(`${n}.webp`)
  const [idle, denken, lesen, erklaeren, werkbank] = [
    'idle',
    'denken',
    'lesen',
    'erklaeren',
    'werkbank',
  ].map(bild)
  if (!idle || !denken || !lesen || !erklaeren || !werkbank) return null
  return {
    name: 'eigen',
    posen: { idle, denken, lesen, erklaeren, sitzen: bild('sitzen') },
    werkbank,
    reden: bild('reden'),
    videos: videosVon((d) => url(`video/${d}`)),
  }
}
