import { blockKeys } from './blockKeys'
import { applyEvent, initialRun } from './reducer'
import type { BotItem, StreamEvent } from './types'

const blocks = (events: StreamEvent[]) => {
  const s = events.reduce(applyEvent, initialRun())
  return (s.items.find((i) => i.kind === 'bot') as BotItem).blocks
}

describe('blockKeys', () => {
  const vorher: StreamEvent[] = [
    { type: 'text', text: 'Ich schaue nach.' },
    { type: 'tool', id: 't1', name: 'Read', input: {} },
    { type: 'tool', id: 't2', name: 'Bash', input: {} },
    { type: 'text', text: 'Fertig.' },
  ]

  // Der Denk-Marker wird VORN eingefügt. Mit dem Index als key bekam danach
  // jeder Block den key seines Nachbarn: alle Werkzeugkarten wurden neu gebaut.
  it('bleiben gleich, wenn der Denk-Marker vorn dazukommt', () => {
    const a = blocks(vorher)
    const b = blocks([...vorher, { type: 'thinking_marker' }])
    expect(b[0]!.t).toBe('thinkmark')
    expect(blockKeys(b).slice(1)).toEqual(blockKeys(a))
  })

  it('bleiben gleich, wenn hinten etwas dazukommt', () => {
    const a = blockKeys(blocks(vorher))
    const b = blockKeys(blocks([...vorher, { type: 'tool', id: 't3', name: 'Edit', input: {} }]))
    expect(b.slice(0, a.length)).toEqual(a)
  })

  it('sind eindeutig, auch bei doppelter oder fehlender Werkzeug-ID', () => {
    const keys = blockKeys([
      { t: 'tool', id: 'x', name: 'Bash', input: {} },
      { t: 'tool', id: 'x', name: 'Bash', input: {} },
      { t: 'tool', id: '', name: 'Bash', input: {} },
      { t: 'tool', id: '', name: 'Bash', input: {} },
      { t: 'text', text: 'a', streaming: false },
      { t: 'text', text: 'b', streaming: false },
    ])
    expect(new Set(keys).size).toBe(keys.length)
  })
})
