// Dem Ende folgen oder stehen bleiben: die Regel hinter dem Scrollen im Chat.
//
// Früher zog jedes neue Zeichen ans Ende, auch wenn man gerade weiter oben las
// (gemessen: 1200 px hochgerollt, nach einer Sekunde wieder unten). Jetzt folgt
// die Ansicht nur, solange man unten ist.
//
// „Unten“ lässt sich nicht einfach messen: die Ansicht scrollt weich
// (AppShell.module.css), und während der Fahrt zum Ende sähe jede Messung aus,
// als stünde man mittendrin. Darum zählt, was der Nutzer TUT:
//  - will er nach oben (Mausrad, Wischen, Bild auf, Sprung zu einer Nachricht),
//    ist sofort Schluss mit Folgen, auch wenn er erst 20 px weit gekommen ist:
//    sonst zöge ihn das nächste Zeichen zurück, bevor er aus der Nähe heraus ist;
//  - bewegt sich die Ansicht nach UNTEN und kommt dem Ende nah, folgt sie wieder;
//  - bewegt sie sich nach oben und ist danach weit vom Ende (Suche im Browser,
//    Sprung zu einem Anker), folgt sie nicht mehr. Wer am Scrollbalken zieht,
//    muss dafür nicht weit kommen: die Hand am Balken ist Absicht genug.
// Die eigene weiche Fahrt bewegt sich nur nach unten und hängt darum nie ab.
//
// Kleine Bewegungen nach oben nah am Ende zählen ohne erkennbare Absicht nicht:
// scrollt man gegen die weiche Fahrt nach unten, zittert die Position um ein
// paar Pixel zurück (gemessen beim Wischen), und das hängte sonst ab.

export interface Folgen {
  /** Neues am Ende holt die Ansicht mit. */
  folgt: boolean
  /** Scrollposition beim letzten Hinsehen: daran zeigt sich die Richtung. */
  top: number
}

/** Was die Ansicht gerade zeigt: Scrollposition und Abstand zum Ende (px). */
export interface Lage {
  top: number
  rest: number
}

/** Wer nach unten scrollt und dem Ende so nah kommt, ist wieder „unten“. */
export const NAH = 120
/** Bis hierhin gilt eine Position als das Ende selbst (halbe Pixel, Zoom). */
const AM_ENDE = 2

export const folgenAnfang = (): Folgen => ({ folgt: true, top: 0 })

/** Die Ansicht hat sich bewegt (scroll-Ereignis). `zieht`: der Nutzer hält
 *  gerade den Scrollbalken. */
export function nachScroll(z: Folgen, l: Lage, zieht = false): Folgen {
  let folgt = z.folgt
  if (l.top > z.top && l.rest < NAH) folgt = true
  // Wird der Inhalt kürzer (Denk-Zeile verschwindet), rutscht die Position auch
  // nach oben, steht dann aber genau am Ende: kein Wegscrollen.
  else if (l.top < z.top && l.rest > (zieht ? AM_ENDE : NAH)) folgt = false
  return folgt === z.folgt && l.top === z.top ? z : { folgt, top: l.top }
}

/** Der Nutzer will nach oben. Ganz oben (oder ohne Scrollbalken) bewegt sich
 *  dabei nichts: dann bleibt es beim Folgen, sonst liefe die nächste Antwort
 *  unbemerkt aus dem Bild. */
export function nachHoch(z: Folgen, l: Lage): Folgen {
  return !z.folgt || l.top <= 0 ? z : { ...z, folgt: false }
}

/** Zum Ende springen: Senden, Session öffnen, Knopf. */
export const nachSprung = (z: Folgen): Folgen => (z.folgt ? z : { ...z, folgt: true })
