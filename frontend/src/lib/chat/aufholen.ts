import type { RunState } from './reducer'

// Nach einem Abriss spielt der Server den Lauf von vorn nach (routes/chat.py,
// stream). Die Anzeige entsteht dabei neu aus einem leeren Lauf. Früher stand
// dieser leere Lauf sofort im Bild: alles, was schon da war, verschwand, bis der
// Rückstand durch war, und dauerte der Ausfall länger als einen Versuch, blieb
// nur der Hinweis „Verbindung verloren“ übrig. Jetzt bleibt stehen, was da war,
// bis der neu aufgebaute Lauf mindestens so weit ist.

/**
 * Wie weit ein Lauf ist, als Zahl: Blasen, Blöcke, Textlänge, Ergebnisse.
 * Jedes Ereignis, das die Anzeige ändert, lässt sie wachsen, keins lässt sie
 * schrumpfen. Derselbe Anfang des Laufs ergibt dieselbe Zahl, egal ob der Text
 * in vielen kleinen Stücken kam oder (im Rückstand, runs.py emit) in einem.
 */
export function umfang(run: RunState): number {
  let n = 0
  for (const it of run.items) {
    n += 1
    if (it.kind !== 'bot') continue
    n += it.blocks.length
    for (const b of it.blocks) {
      if (b.t === 'text') n += b.text.length
      else if (b.t === 'tool') n += (b.result ? 1 : 0) + (b.denied ? 1 : 0)
    }
  }
  return n
}

/** Hält die Anzeige eines neu angedockten Laufs zurück, bis er den alten eingeholt hat. */
export interface Aufholer {
  /** Der neue Lauf darf gezeigt werden. */
  readonly fertig: boolean
  /** Nach einem Paket: hat der neue Lauf den alten eingeholt? */
  pruefen: (rs: RunState) => boolean
  /** Nicht länger warten (der Rückstand ist durch, mehr kommt gerade nicht). */
  aufgeben: () => void
}

/** `alt`: was vor dem Abriss zu sehen war; null = erstes Andocken, nichts zurückzuhalten. */
export function aufholer(alt: RunState | null): Aufholer {
  const ziel = alt ? umfang(alt) : 0
  let fertig = !alt
  return {
    get fertig() {
      return fertig
    },
    pruefen(rs) {
      if (!fertig && umfang(rs) >= ziel) fertig = true
      return fertig
    },
    aufgeben() {
      fertig = true
    },
  }
}

/** Wartezeit vor dem n-ten Versuch in Folge (ab 1): 1, 2, 4, 8, dann 15 s. */
export const wartezeit = (versuch: number, erste = 1000, max = 15_000) =>
  Math.min(erste * 2 ** Math.max(0, versuch - 1), max)
