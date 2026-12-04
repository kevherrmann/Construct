import { useEffect, useState } from 'react'
import { applyEvent, initialRun, type RunState } from '@/lib/chat/reducer'
import { SseParser } from '@/lib/chat/sse'
import { aufholer, wartezeit } from '@/lib/chat/aufholen'

/** Der laufende Zug einer Person, live mitgelesen (Aufträge-Ansicht, Sprechblase im
 *  Raum). Der Server spielt beim Verbinden alles bisher Passierte nach: man steigt
 *  mittendrin ein und hat trotzdem den ganzen Zug. `fertig` = der Zug ist zu Ende,
 *  `weg` = er ist nicht mehr abrufbar. Ohne `runId` passiert nichts. */
interface Stand {
  run: string
  lauf: RunState
  weg: boolean
  fertig: boolean
}
const LEER: Omit<Stand, 'run'> = { lauf: initialRun(), weg: false, fertig: false }

export function useLiveZug(runId: string | null | undefined) {
  // Der Stand gehört zu einem Zug: wechselt die ID, gilt er nicht mehr.
  const [stand, setStand] = useState<Stand | null>(null)
  useEffect(() => {
    if (!runId) return
    const setze = (x: Partial<Omit<Stand, 'run'>>) =>
      setStand((v) => ({ ...(v?.run === runId ? v : { ...LEER, run: runId }), ...x }))
    const ctrl = new AbortController()
    ;(async () => {
      // Ein Abriss (Netz, Schlaf, Proxy) heilt durch Neuverbinden, genau wie im
      // Chat. Ohne das bliebe die Anzeige für immer auf "arbeitet gerade" stehen.
      // Der Server spielt dabei von vorn nach: was schon zu sehen war, bleibt
      // stehen, bis der Rückstand es eingeholt hat (lib/chat/aufholen.ts).
      let gezeigt: RunState | null = null
      // Fehlversuche in Folge: nach 40 ist Schluss (gut neun Minuten Ausfall).
      let fehl = 0
      while (fehl < 40 && !ctrl.signal.aborted) {
        let rs = initialRun()
        const holt = aufholer(gezeigt)
        let empfangen = 0
        let stille: ReturnType<typeof setTimeout> | undefined
        const zeigen = () => {
          holt.aufgeben()
          gezeigt = rs
          setze({ lauf: rs })
        }
        let zu = false
        try {
          const res = await fetch(`/api/stream/${encodeURIComponent(runId)}`, {
            signal: ctrl.signal,
          })
          if (res.status === 404) {
            setze({ weg: true })
            return
          }
          // Alles andere (Server fährt hoch, Proxy) ist ein Abriss: neu versuchen.
          if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)
          setze({ weg: false })
          const reader = res.body.getReader()
          const dec = new TextDecoder()
          const parser = new SseParser()
          for (;;) {
            const { value, done } = await reader.read()
            if (done) break
            let neu = false
            for (const ev of parser.push(dec.decode(value, { stream: true }))) {
              rs = applyEvent(rs, ev)
              neu = true
              empfangen++
              if (ev.type === 'closed' || ev.type === 'done' || ev.type === 'error') zu = true
            }
            clearTimeout(stille)
            if (zu) {
              zeigen()
              setze({ fertig: true })
              return
            }
            if (!neu) continue
            if (holt.fertig || holt.pruefen(rs)) zeigen()
            // Rückstand durch, aber kürzer als vorher (Server neu gestartet): gilt trotzdem.
            else stille = setTimeout(zeigen, 250)
          }
        } catch {
          if (ctrl.signal.aborted) return
        } finally {
          clearTimeout(stille)
        }
        // Erst bald, dann seltener nachfragen; eine Verbindung, die etwas brachte, zählt neu.
        fehl = empfangen ? 1 : fehl + 1
        await new Promise((r) => setTimeout(r, wartezeit(fehl, 1500)))
      }
    })()
    return () => ctrl.abort()
  }, [runId])
  return stand && stand.run === runId ? stand : LEER
}
