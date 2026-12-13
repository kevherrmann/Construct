import { applyEvent, initialRun, type RunState } from './reducer'
import type { BotItem, StreamEvent } from './types'
import { SseParser } from './sse'

const run = (events: StreamEvent[]): RunState => events.reduce(applyEvent, initialRun())
const bots = (s: RunState) => s.items.filter((i): i is BotItem => i.kind === 'bot')

describe('applyEvent', () => {
  it('sammelt Text-Deltas in einem Block und schließt ihn bei done', () => {
    const s = run([
      { type: 'text', text: 'Hal' },
      { type: 'text', text: 'lo' },
    ])
    expect(bots(s)[0]!.thinking).toBe(false)
    expect(bots(s)[0]!.blocks).toEqual([{ t: 'text', text: 'Hallo', streaming: true }])
    const done = applyEvent(s, { type: 'done' })
    expect(bots(done)[0]!.blocks[0]).toEqual({ t: 'text', text: 'Hallo', streaming: false })
  })

  it('beginnt nach einem Werkzeug einen neuen Text-Block', () => {
    const s = run([
      { type: 'text', text: 'Ich schaue nach.' },
      { type: 'tool', id: 't1', name: 'Read', input: { file_path: '/a.txt' } },
      { type: 'tool_result', id: 't1', content: 'Inhalt' },
      { type: 'text', text: 'Fertig.' },
    ])
    const b = bots(s)[0]!.blocks
    expect(b.map((x) => x.t)).toEqual(['text', 'tool', 'text'])
    expect(b[0]).toMatchObject({ streaming: false })
    expect(b[1]).toMatchObject({ result: { content: 'Inhalt', isError: false } })
  })

  it('listet erfolgreich geschriebene Dateien nach der Statistik', () => {
    const s = run([
      { type: 'tool', id: 'w1', name: 'Write', input: { file_path: '/x/a.md', content: 'x' } },
      { type: 'tool_result', id: 'w1', content: 'ok' },
      { type: 'tool', id: 'w2', name: 'Edit', input: { file_path: '/x/b.md' } },
      { type: 'tool_result', id: 'w2', content: 'kaputt', is_error: true },
      { type: 'stats', duration_ms: 1200, out: 50, model: 'claude-opus-5-5' },
    ])
    const b = bots(s)[0]!.blocks
    expect(b.slice(-2)[0]).toMatchObject({ t: 'stats', model: 'claude-opus-5-5' })
    expect(b.slice(-1)[0]).toEqual({ t: 'files', paths: ['/x/a.md'] })
    expect(s.written).toEqual({})
  })

  it('zeigt Skills als Banner; eine gespeicherte SKILL.md zusätzlich als Werkzeug', () => {
    const s = run([
      { type: 'tool', id: 's1', name: 'Skill', input: { command: 'pdf' } },
      {
        type: 'tool',
        id: 's2',
        name: 'Write',
        input: { file_path: '/h/.claude/skills/foo/SKILL.md' },
      },
    ])
    const b = bots(s)[0]!.blocks
    expect(b[0]).toEqual({ t: 'skill', kind: 'used', label: 'pdf' })
    expect(b[1]).toEqual({ t: 'skill', kind: 'saved', label: 'foo' })
    expect(b[2]).toMatchObject({ t: 'tool', name: 'Write' })
  })

  it('eingeworfene Nachricht: eigene Blase, danach neuer Zug', () => {
    const s = run([
      { type: 'text', text: 'A' },
      { type: 'user_inject', text: 'Stopp, anders!', urls: ['/uploads/x.png'] },
      { type: 'text', text: 'B' },
    ])
    expect(s.items.map((i) => i.kind)).toEqual(['bot', 'user', 'bot'])
    expect(s.items[1]).toMatchObject({
      text: 'Stopp, anders!',
      urls: ['/uploads/x.png'],
      editable: false,
    })
    expect(bots(s)[1]!.blocks[0]).toMatchObject({ text: 'B' })
  })

  it('Nachlauf: Hinweis, dann neuer Zug', () => {
    const s = run([
      { type: 'text', text: 'Starte Build.' },
      { type: 'nachlauf', tasks: ['npm run build'] },
      { type: 'neuer_zug' },
      { type: 'text', text: 'Build fertig.' },
    ])
    expect(bots(s)).toHaveLength(2)
    expect(bots(s)[0]!.blocks.slice(-1)[0]).toMatchObject({
      t: 'note',
      note: { params: { tasks: 'npm run build' } },
    })
  })

  it('zeigt einen Abbruch statt einer scheinbar erledigten Hintergrundaufgabe', () => {
    const s = run([
      { type: 'nachlauf', tasks: ['Build'] },
      { type: 'nachlauf_ende', incomplete: true },
    ])
    expect(bots(s)[0]!.blocks.slice(-1)[0]).toMatchObject({
      t: 'note',
      note: { key: 'Keine Abschlussmeldung erhalten. Bitte prüfe den Aufgabenstatus.' },
    })
  })

  it('ohne Chrome: Hinweis im Zug', () => {
    const s = run([{ type: 'ohne_chrome' }, { type: 'text', text: 'Hallo' }])
    expect(bots(s)).toHaveLength(1)
    expect(bots(s)[0]!.blocks[0]).toMatchObject({ t: 'note' })
    expect(bots(s)[0]!.blocks[1]).toMatchObject({ t: 'text', text: 'Hallo' })
  })

  it('Denk-Marker steht immer oben und nur einmal', () => {
    const s = run([
      { type: 'text', text: 'x' },
      { type: 'thinking_marker' },
      { type: 'thinking_marker' },
    ])
    expect(bots(s)[0]!.blocks.map((b) => b.t)).toEqual(['thinkmark', 'text'])
  })

  it('abgelehnte Werkzeuge: Schloss am Werkzeug, ein Hinweis am Zugende', () => {
    const s = run([
      { type: 'tool', id: 't1', name: 'Bash', input: { command: 'touch x' } },
      { type: 'verweigert', id: 't1', name: 'Bash' },
      { type: 'tool_result', id: 't1', content: 'needs approval', is_error: true },
      { type: 'tool', id: 't2', name: 'Bash', input: { command: 'touch y' } },
      { type: 'verweigert', id: 't2', name: 'Bash' },
      { type: 'stats', duration_ms: 1, out: 1 },
    ])
    const blocks = bots(s)[0]!.blocks
    expect(blocks.filter((b) => b.t === 'tool').every((b) => b.t === 'tool' && b.denied)).toBe(true)
    expect(blocks.slice(-1)[0]).toEqual({ t: 'verweigert', names: ['Bash'] })
    expect(s.verweigert).toEqual([])
  })

  it('Ergebnis und Ablehnung finden ihr Werkzeug auch in einer früheren Blase', () => {
    const s = run([
      { type: 'tool', id: 't1', name: 'Bash', input: { command: 'sleep 5' } },
      { type: 'tool', id: 't2', name: 'Bash', input: { command: 'touch x' } },
      { type: 'user_inject', text: 'und noch das' },
      { type: 'tool', id: 't3', name: 'Read', input: { file_path: '/a' } },
      { type: 'tool_result', id: 't1', content: 'fertig' },
      { type: 'verweigert', id: 't2', name: 'Bash' },
      { type: 'tool_result', id: 't3', content: 'Inhalt' },
    ])
    const [erste, zweite] = bots(s)
    expect(erste!.blocks[0]).toMatchObject({ id: 't1', result: { content: 'fertig' } })
    expect(erste!.blocks[1]).toMatchObject({ id: 't2', denied: true })
    expect(erste!.blocks[1]).not.toHaveProperty('result')
    expect(zweite!.blocks.find((b) => b.t === 'tool')).toMatchObject({
      id: 't3',
      result: { content: 'Inhalt', isError: false },
    })
  })

  it('ein Ergebnis ohne passendes Werkzeug ändert die Blasen nicht', () => {
    const vorher = run([{ type: 'tool', id: 't1', name: 'Bash', input: {} }])
    const ohneId = applyEvent(vorher, { type: 'tool_result', content: 'x' })
    const fremd = applyEvent(vorher, { type: 'tool_result', id: 'gibt-es-nicht', content: 'x' })
    expect(ohneId.items).toBe(vorher.items)
    expect(fremd.items).toBe(vorher.items)
  })

  // Der Denk-Marker schiebt sich vor die Werkzeuge: die Stelle wird vor dem
  // Ändern gesucht und muss danach noch stimmen.
  it('das Ergebnis trifft sein Werkzeug auch nach einem eingeschobenen Denk-Marker', () => {
    const s = run([
      { type: 'tool', id: 't1', name: 'Bash', input: {} },
      { type: 'tool', id: 't2', name: 'Read', input: {} },
      { type: 'thinking_marker' },
      { type: 'tool_result', id: 't2', content: 'zwei' },
      { type: 'tool_result', id: 't1', content: 'eins', is_error: true },
    ])
    const b = bots(s)[0]!.blocks
    expect(b.map((x) => x.t)).toEqual(['thinkmark', 'tool', 'tool'])
    expect(b[1]).toMatchObject({ id: 't1', result: { content: 'eins', isError: true } })
    expect(b[2]).toMatchObject({ id: 't2', result: { content: 'zwei', isError: false } })
  })

  // Unveränderte Blöcke behalten ihre Identität: daran hängt, dass BlockView
  // (memo) beim Streamen nur den wachsenden Block neu zeichnet.
  it('lässt unveränderte Blöcke dieselben Objekte bleiben', () => {
    const a = run([
      { type: 'tool', id: 't1', name: 'Bash', input: {} },
      { type: 'tool_result', id: 't1', content: 'ok' },
      { type: 'text', text: 'Hal' },
    ])
    const b = applyEvent(a, { type: 'text', text: 'lo' })
    expect(bots(b)[0]!.blocks[0]).toBe(bots(a)[0]!.blocks[0])
    expect(bots(b)[0]!.blocks[1]).not.toBe(bots(a)[0]!.blocks[1])
  })

  it('Fehler landen als Block im Zug', () => {
    const s = run([{ type: 'error', message: 'claude nicht gefunden' }])
    expect(bots(s)[0]!.blocks).toEqual([{ t: 'error', message: 'claude nicht gefunden' }])
  })
})

describe('SseParser', () => {
  it('setzt zerstückelte Pakete zusammen und überspringt Müll', () => {
    const p = new SseParser()
    expect(p.push('data: {"type":"te')).toEqual([])
    expect(
      p.push('xt","text":"a"}\n\n: ping\n\ndata: kaputt\n\ndata: {"type":"done"}\n\n'),
    ).toEqual([{ type: 'text', text: 'a' }, { type: 'done' }])
  })
})
