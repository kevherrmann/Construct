import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { create } from 'zustand'
import { useSessions, type SessionInfo } from '@/api/chat'
import { offenLesen, offenMerken, type Gemerkt } from '@/lib/chat/merken'
import { useChat, type Conv } from '@/stores/chat'
import { transkriptOrdner } from '@/views/tickets/format'

// Nach dem Neuladen die Session wieder öffnen, die offen war. Früher begann
// jedes F5 mit einem neuen Chat; lief gerade eine Antwort, musste man die
// Session erst in der Liste suchen, damit die Ansicht wieder andockt.
//
// Gemerkt wird im sessionStorage, nicht in der Adresse: `?session=` ist ein
// einmaliger Befehl („öffne diese“, vom Kalender oder Ticket-Board), den die
// Chat-Ansicht danach aus der Adresse nimmt. Bliebe er stehen, öffnete jeder
// Wechsel zurück in den Chat wieder die verlinkte Session statt der aktuellen.

/** Steht das Wiederöffnen noch aus? Dann zeigt der Chat so lange nicht die Begrüßung. */
export const useWiederkehr = create(() => ({ stehtAus: !!offenLesen() }))

/** Noch unberührt: der neue Chat, mit dem jede Seite beginnt. */
const unberuehrt = (c: Conv | undefined) =>
  !!c && !c.sessionId && !c.busy && !c.run && c.history.every((i) => i.kind === 'note')

/**
 * Welche Session nach dem Neuladen wieder aufgeht, oder keine.
 *
 * Nur was es noch gibt: sie steht in der Liste, oder zu ihr läuft gerade eine
 * Antwort (eine eben begonnene Session steht noch nicht in der Liste). Eine
 * inzwischen gelöschte bliebe sonst als leere Hülle offen, und die nächste
 * Nachricht ginge an eine Session, die es nicht gibt.
 */
export function wiederZuOeffnen(
  gemerkt: Gemerkt | null,
  liste: SessionInfo[],
  running: Record<string, string>,
): SessionInfo | null {
  if (!gemerkt) return null
  const gelistet = liste.find((x) => x.id === gemerkt.id)
  // Der gemerkte Ordner gewinnt: in ihm hat diese Ansicht zuletzt gearbeitet.
  if (gelistet) return { ...gelistet, cwd: gemerkt.cwd || gelistet.cwd }
  if (!running[gemerkt.id] || !gemerkt.cwd) return null
  return {
    id: gemerkt.id,
    project: transkriptOrdner(gemerkt.cwd),
    cwd: gemerkt.cwd,
    title: '',
    renamed: false,
    mtime: 0,
    archived: false,
    agent: '',
  }
}

/** Was von der aktiven Unterhaltung zu merken ist; `undefined` = so lassen. */
export function zuMerken(c: Conv | undefined): Gemerkt | null | undefined {
  if (c?.sessionId) return { id: c.sessionId, cwd: c.cwd ?? '' }
  // Beim Bearbeiten zweigt der Server ab, die neue ID kommt erst mit dem Stream:
  // bis dahin gilt die alte weiter. Ein neuer Chat hat davor schon „keine“ gemerkt.
  if (c?.busy) return undefined
  return null
}

/** Einmal in der App-Hülle: öffnet nach dem Neuladen die gemerkte Session und
 *  merkt sich ab dann, welche offen ist. */
export function useLetzteSession() {
  const sessions = useSessions()
  const [params] = useSearchParams()
  const link = !!params.get('session')
  const fehler = sessions.isError

  useEffect(() => {
    // Die Liste kommt nicht (Server weg): Begrüßung zeigen, das Gemerkte bleibt
    // fürs nächste Mal stehen.
    if (fehler) useWiederkehr.setState({ stehtAus: false })
  }, [fehler])

  const daten = sessions.data
  useEffect(() => {
    if (!daten) return
    const chat = useChat.getState()
    // Ein Link (?session=) oder eine inzwischen begonnene Unterhaltung geht vor.
    const s =
      !link && unberuehrt(chat.active())
        ? wiederZuOeffnen(offenLesen(), daten.sessions, daten.running)
        : null
    // openSession stellt die Unterhaltung sofort hin (geladen wird danach):
    // zwischen „steht aus“ und der Session blitzt die Begrüßung nicht auf.
    if (s) void chat.openSession(s, daten.running[s.id])
    useWiederkehr.setState({ stehtAus: false })

    // Erst ab hier merken: vorher stünde nur der leere Chat vom Seitenstart da
    // und überschriebe, was wieder aufgehen soll.
    let zuletzt: string | undefined
    const merken = () => {
      const g = zuMerken(useChat.getState().active())
      if (g === undefined) return
      const neu = g ? `${g.id}\n${g.cwd}` : ''
      if (neu === zuletzt) return
      zuletzt = neu
      offenMerken(g)
    }
    merken()
    return useChat.subscribe(merken)
    // Nur beim ersten Eintreffen der Liste: `daten` wird danach bloß noch wahr
    // oder falsch gelesen, `link` gilt für den Seitenstart.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!daten])
}
