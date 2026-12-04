import { aufholer, umfang, wartezeit } from './aufholen'
import { applyEvent, initialRun } from './reducer'
import type { StreamEvent } from './types'

const run = (events: StreamEvent[]) => events.reduce(applyEvent, initialRun())

const lauf: StreamEvent[] = [
  { type: 'text', text: 'Ich ' },
  { type: 'text', text: 'schaue ' },
  { type: 'text', text: 'nach.' },
  { type: 'tool', id: 't1', name: 'Read', input: {} },
  { type: 'tool_result', id: 't1', content: 'Inhalt' },
  { type: 'tool', id: 't2', name: 'Bash', input: {} },
  { type: 'verweigert', id: 't2', name: 'Bash' },
  { type: 'user_inject', text: 'noch was' },
  { type: 'text', text: 'Fertig.' },
]

describe('umfang', () => {
  it('wächst mit jedem Ereignis, das etwas zeigt, und schrumpft nie', () => {
    let s = initialRun()
    let vorher = umfang(s)
    for (const ev of lauf) {
      s = applyEvent(s, ev)
      const jetzt = umfang(s)
      expect(jetzt).toBeGreaterThan(vorher)
      vorher = jetzt
    }
  })

  // Im Rückstand schickt der Server aufeinanderfolgenden Text in einem Stück.
  it('ist gleich, ob der Text in Stücken oder am Stück kam', () => {
    const amStueck: StreamEvent[] = [{ type: 'text', text: 'Ich schaue nach.' }, ...lauf.slice(3)]
    expect(umfang(run(amStueck))).toBe(umfang(run(lauf)))
  })
})

describe('aufholer', () => {
  it('hält nichts zurück, wenn vorher nichts zu sehen war', () => {
    expect(aufholer(null).fertig).toBe(true)
  })

  it('gibt den neuen Lauf erst frei, wenn er so weit ist wie der alte', () => {
    const alt = run(lauf.slice(0, 6))
    const h = aufholer(alt)
    expect(h.fertig).toBe(false)
    let s = initialRun()
    const frei: boolean[] = []
    for (const ev of lauf) {
      s = applyEvent(s, ev)
      frei.push(h.pruefen(s))
    }
    expect(frei).toEqual([false, false, false, false, false, true, true, true, true])
    expect(h.fertig).toBe(true)
  })

  it('gibt auf Wunsch frei (der Rückstand ist durch und kürzer als gedacht)', () => {
    const h = aufholer(run(lauf))
    expect(h.pruefen(run(lauf.slice(0, 2)))).toBe(false)
    h.aufgeben()
    expect(h.fertig).toBe(true)
  })
})

describe('wartezeit', () => {
  it('verdoppelt sich bis zur Obergrenze', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map((n) => wartezeit(n))).toEqual([
      1000, 2000, 4000, 8000, 15_000, 15_000, 15_000,
    ])
    expect(wartezeit(0)).toBe(1000)
    expect([1, 2, 3].map((n) => wartezeit(n, 1500))).toEqual([1500, 3000, 6000])
  })
})
