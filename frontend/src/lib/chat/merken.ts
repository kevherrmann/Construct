// Was ein Neuladen überleben soll: der angefangene Text im Eingabefeld (je
// Session) und welche Session offen war. sessionStorage statt localStorage: es
// gilt für genau dieses Fenster. Zwei Fenster haben je ihre eigene Session
// offen, und ein frisch geöffnetes Fenster beginnt wie bisher mit einem neuen
// Chat. Fehlt der Speicher (manche WebViews, strenge Einstellungen), gilt alles
// nur bis zum Neuladen, wie früher.

const ENTWURF = 'mxentwurf:'
const OFFEN = 'mxoffen'
/** Platz für den Entwurf eines Chats, der noch keine Session-ID hat. */
const NEU = 'neu'

function lesen(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function schreiben(key: string, value: string | null) {
  try {
    if (value === null) window.sessionStorage.removeItem(key)
    else window.sessionStorage.setItem(key, value)
  } catch {
    /* siehe oben */
  }
}

/** Angefangener Text dieser Session; `null` = neuer Chat ohne Session-ID. */
export const entwurfLesen = (sid: string | null): string => lesen(ENTWURF + (sid ?? NEU)) ?? ''

/** Leerer Text räumt den Eintrag weg: sonst sammelte sich je Session einer an. */
export const entwurfMerken = (sid: string | null, text: string) =>
  schreiben(ENTWURF + (sid ?? NEU), text ? text : null)

/** Die offene Session: ID und Ordner. Den Ordner braucht es, um sie wieder zu
 *  öffnen, solange sie noch nicht in der Liste steht (gerade erst begonnen). */
export interface Gemerkt {
  id: string
  cwd: string
}

/** Die Session, die in diesem Fenster zuletzt offen war (null = ein neuer Chat). */
export function offenLesen(): Gemerkt | null {
  try {
    const g = JSON.parse(lesen(OFFEN) ?? 'null') as Partial<Gemerkt> | null
    return g && typeof g.id === 'string' && g.id
      ? { id: g.id, cwd: typeof g.cwd === 'string' ? g.cwd : '' }
      : null
  } catch {
    return null
  }
}

export const offenMerken = (g: Gemerkt | null) => schreiben(OFFEN, g ? JSON.stringify(g) : null)
