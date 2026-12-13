import { FIGUR, type Rechteck } from './stationen'

// Wo man die Figur anklicken kann (Prozent): am Podest bzw. an der Werkbank.
export const FIGUR_PODEST: Rechteck = {
  l: FIGUR.x - 4,
  t: FIGUR.y - FIGUR.h + 3,
  w: 8,
  h: FIGUR.h - 3,
}
export const FIGUR_WERKBANK: Rechteck = { l: 66.8, t: 26.6, w: 9.2, h: 51 }

export const platz = (r: Rechteck) => ({
  left: `${r.l}%`,
  top: `${r.t}%`,
  width: `${r.w}%`,
  height: `${r.h}%`,
})
