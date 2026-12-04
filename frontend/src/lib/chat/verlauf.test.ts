import type { BotItem, ChatItem, StreamEvent, TranscriptMessage } from './types'
import { applyEvent, initialRun } from './reducer'
import {
  mitFirmaGeteilt,
  ohneLaufAnfang,
  schritteText,
  teileAn,
  transcriptItems,
  verlaufAnhaengen,
} from './verlauf'

const a = (text: string, ts?: string): TranscriptMessage => ({ role: 'assistant', text, ts })
const u = (text: string, uuid?: string): TranscriptMessage => ({ role: 'user', text, uuid })
const bot = (it: ChatItem | undefined) => {
  if (it?.kind !== 'bot') throw new Error('keine Antwort')
  return it
}
/** Kurzform der Blöcke: Text als Text, Werkzeugzeile wie angezeigt. */
const kurz = (it: BotItem) =>
  it.blocks.map((b) =>
    b.t === 'text' ? b.text : b.t === 'schritte' ? `› ${schritteText(b.schritte)}` : b.t,
  )
const ms = (iso: string) => new Date(iso).getTime()

describe('transcriptItems', () => {
  it('fasst alles zwischen zwei Nachrichten des Nutzers zu einer Blase zusammen', () => {
    const items = transcriptItems([
      u('Mach das'),
      a('Ich schaue nach.'),
      a('› [Tool: Bash]'),
      a('› [Tool: Bash]'),
      a('› [Tool: Read]'),
      a('Zwischenstand.'),
      a('› [Tool: Bash]'),
      a('Fertig.'),
      u('Danke'),
      a('Gern.'),
    ])
    expect(items.map((i) => i.kind)).toEqual(['user', 'bot', 'user', 'bot'])
    expect(kurz(bot(items[1]))).toEqual([
      'Ich schaue nach.',
      '› Bash ×2 · Read',
      'Zwischenstand.',
      '› Bash',
      'Fertig.',
    ])
    expect(kurz(bot(items[3]))).toEqual(['Gern.'])
  })

  it('lässt Nachrichten des Nutzers einzeln und in ihrer Reihenfolge (Bearbeiten zählt sie)', () => {
    const items = transcriptItems([u('gleich', 'u1'), a('x'), u('gleich', 'u2'), u('anders', 'u3')])
    const nutzer = items.filter((i) => i.kind === 'user')
    expect(nutzer.map((i) => [i.text, i.uuid, i.editable])).toEqual([
      ['gleich', 'u1', true],
      ['gleich', 'u2', true],
      ['anders', 'u3', true],
    ])
  })

  it('trennt Text und Werkzeugzeile, die in einer Nachricht stehen', () => {
    const items = transcriptItems([a('Erst lesen.\n› [Tool: Read]\n› [Tool: Grep]\nDann weiter.')])
    expect(kurz(bot(items[0]))).toEqual(['Erst lesen.', '› Read · Grep', 'Dann weiter.'])
  })

  it('lässt eine Werkzeugzeile in einem Codeblock als Text stehen', () => {
    const text = 'So sieht es aus:\n```\n› [Tool: Bash]\n```\nEnde.'
    const items = transcriptItems([a(text)])
    expect(kurz(bot(items[0]))).toEqual([text])
  })

  it('nimmt nur ganze Zeilen als Werkzeugzeile', () => {
    const items = transcriptItems([a('Die Zeile › [Tool: Bash] steht mitten im Satz.')])
    expect(bot(items[0]).blocks.map((b) => b.t)).toEqual(['text'])
  })

  it('überspringt leere Nachrichten und merkt sich die Zeit der ersten', () => {
    const items = transcriptItems([
      a('  ', '2026-10-01T10:00:00Z'),
      a('Eins', '2026-10-01T10:00:05Z'),
      a('Zwei', '2026-10-01T10:00:09Z'),
    ])
    expect(items).toHaveLength(1)
    const b = bot(items[0])
    expect(b.ts).toBe(ms('2026-10-01T10:00:05Z'))
    expect(b.verlauf).toBe(true)
    expect(b.blocks.map((x) => (x.t === 'text' ? x.ts : null))).toEqual([
      ms('2026-10-01T10:00:05Z'),
      ms('2026-10-01T10:00:09Z'),
    ])
  })
})

describe('verlaufAnhaengen', () => {
  it('lässt die letzte geladene Antwort wachsen und behält ihre id', () => {
    const vorher = transcriptItems([u('Los'), a('Eins'), a('› [Tool: Bash]')])
    const nachher = verlaufAnhaengen(vorher, [
      a('› [Tool: Bash]'),
      a('Zwei'),
      u('Weiter'),
      a('Drei'),
    ])
    expect(nachher.map((i) => i.kind)).toEqual(['user', 'bot', 'user', 'bot'])
    expect(nachher[1]!.id).toBe(vorher[1]!.id)
    expect(kurz(bot(nachher[1]))).toEqual(['Eins', '› Bash ×2', 'Zwei'])
    // Der alte Verlauf bleibt, wie er war (der Store vergleicht per Identität).
    expect(kurz(bot(vorher[1]))).toEqual(['Eins', '› Bash'])
    expect(nachher[0]).toBe(vorher[0])
  })

  it('ergibt dasselbe wie einmal ganz geladen', () => {
    const alle = [u('Los'), a('Eins'), a('› [Tool: Bash]'), a('› [Tool: Read]'), a('Zwei')]
    for (let n = 1; n < alle.length; n++) {
      const geteilt = verlaufAnhaengen(transcriptItems(alle.slice(0, n)), alle.slice(n))
      expect(geteilt.map((i) => (i.kind === 'bot' ? kurz(i) : i.kind))).toEqual(
        transcriptItems(alle).map((i) => (i.kind === 'bot' ? kurz(i) : i.kind)),
      )
    }
  })

  it('hängt nicht an eine live gestreamte Antwort an', () => {
    const live: ChatItem = {
      kind: 'bot',
      id: 'b-live',
      thinking: false,
      blocks: [{ t: 'text', text: 'live', streaming: false }],
    }
    const nachher = verlaufAnhaengen([live], [a('von woanders')])
    expect(nachher).toHaveLength(2)
    expect(nachher[0]).toBe(live)
  })

  it('gibt ohne Neues dieselbe Liste zurück', () => {
    const vorher = transcriptItems([u('Los'), a('Eins')])
    expect(verlaufAnhaengen(vorher, [])).toBe(vorher)
    expect(verlaufAnhaengen(vorher, [a('   ')])).toBe(vorher)
  })
})

describe('teileAn / mitFirmaGeteilt', () => {
  const t = (s: number) => `2026-10-01T10:00:${String(s).padStart(2, '0')}Z`
  const zeit = (s: number) => ms(t(s))
  const verlauf = () =>
    transcriptItems([
      u('Los'),
      a('Eins', t(10)),
      a('› [Tool: Bash]', t(20)),
      a('› [Tool: Read]', t(30)),
      a('Zwei', t(40)),
    ])

  it('teilt die Blase dort, wo die Firma dazwischen geschrieben hat', () => {
    const b = bot(verlauf()[1])
    const st = teileAn(b, [zeit(15)])
    expect(st.map(kurz)).toEqual([['Eins'], ['› Bash · Read', 'Zwei']])
    // Die id bleibt (Bausteine hängen daran), das Stück unterscheidet für React.
    expect(st.map((x) => [x.id, x.stueck, x.ts])).toEqual([
      [b.id, undefined, zeit(10)],
      [b.id, 1, zeit(20)],
    ])
  })

  it('teilt auch mitten in einer Werkzeugzeile', () => {
    const st = teileAn(bot(verlauf()[1]), [zeit(25)])
    expect(st.map(kurz)).toEqual([
      ['Eins', '› Bash'],
      ['› Read', 'Zwei'],
    ])
  })

  it('macht aus mehreren Zeilen an derselben Stelle einen Schnitt, sonst je einen', () => {
    const b = bot(verlauf()[1])
    expect(teileAn(b, [zeit(12), zeit(15)])).toHaveLength(2)
    expect(teileAn(b, [zeit(15), zeit(35)]).map(kurz)).toEqual([
      ['Eins'],
      ['› Bash · Read'],
      ['Zwei'],
    ])
  })

  it('lässt die Blase ganz, wenn die Zeile davor oder dahinter liegt', () => {
    const b = bot(verlauf()[1])
    expect(teileAn(b, [zeit(5)])).toEqual([b])
    expect(teileAn(b, [zeit(50)])).toEqual([b])
    expect(teileAn(b, [])).toEqual([b])
  })

  // Der Chat stellt eine Firmenzeile vor die erste Blase, die jünger ist als sie.
  // Mit geteilten Blasen muss dieselbe Reihenfolge herauskommen wie mit einer
  // Blase je Nachricht.
  it('ergibt mit Firmenzeilen dieselbe Reihenfolge wie eine Blase je Nachricht', () => {
    const msgs = [
      a('Eins', t(10)),
      a('› [Tool: Bash]', t(20)),
      a('› [Tool: Read]', t(30)),
      a('Zwei', t(40)),
    ]
    const einsortiert = (items: ChatItem[], zeiten: number[]) => {
      const out: string[] = []
      let fi = 0
      for (const it of items) {
        const ts = 'ts' in it ? it.ts : undefined
        if (ts) while (fi < zeiten.length && zeiten[fi]! < ts) out.push(`F${fi++}`)
        if (it.kind === 'bot')
          for (const blk of it.blocks)
            if (blk.t === 'text') out.push(blk.text)
            else if (blk.t === 'schritte') out.push(...blk.schritte.map((x) => x.name))
      }
      while (fi < zeiten.length) out.push(`F${fi++}`)
      return out
    }
    for (const zeiten of [
      [zeit(5)],
      [zeit(15)],
      [zeit(25)],
      [zeit(35)],
      [zeit(45)],
      [zeit(15), zeit(25), zeit(35)],
    ]) {
      const einzeln = msgs.flatMap((m) => transcriptItems([m]))
      const zusammen = mitFirmaGeteilt(transcriptItems(msgs), zeiten)
      expect(einsortiert(zusammen, zeiten)).toEqual(einsortiert(einzeln, zeiten))
    }
  })

  it('gibt ohne Schnitt dieselbe Liste zurück und teilt keine live gestreamte Antwort', () => {
    const items = verlauf()
    expect(mitFirmaGeteilt(items, [])).toBe(items)
    expect(mitFirmaGeteilt(items, [zeit(50)])).toBe(items)
    const live: ChatItem = {
      kind: 'bot',
      id: 'b-live',
      thinking: false,
      ts: zeit(10),
      blocks: [
        { t: 'text', text: 'a', streaming: false, ts: zeit(10) },
        { t: 'text', text: 'b', streaming: false, ts: zeit(40) },
      ],
    }
    const liste = [live]
    expect(mitFirmaGeteilt(liste, [zeit(20)])).toBe(liste)
  })
})

describe('schritteText', () => {
  it('zählt je Werkzeug, in der Reihenfolge des ersten Aufrufs', () => {
    const namen = ['Bash', 'Read', 'Bash', 'Bash', 'Edit', 'Read']
    expect(schritteText(namen.map((name) => ({ name })))).toBe('Bash ×3 · Read ×2 · Edit')
  })
})

describe('ohneLaufAnfang', () => {
  const lauf = (events: StreamEvent[]) => events.reduce(applyEvent, initialRun()).items
  const arten = (items: ChatItem[]) =>
    items.map((i) => (i.kind === 'bot' ? kurz(i).join('|') : i.kind))
  const zug: StreamEvent[] = [
    { type: 'thinking_marker' },
    { type: 'text', text: 'Ich schaue ' },
    { type: 'text', text: 'nach.' },
    { type: 'tool', id: 't1', name: 'Bash', input: {} },
    { type: 'tool_result', id: 't1', content: 'ok' },
    { type: 'text', text: 'Zwischenstand:\n\nes läuft.' },
    { type: 'tool', id: 't2', name: 'Read', input: {} },
  ]
  const davor = [u('Früher'), a('Alte Antwort.'), a('› [Tool: Bash]')]

  it('nimmt aus dem Verlauf, was der Lauf selbst noch einmal zeigt', () => {
    const geladen = transcriptItems([
      ...davor,
      u('Mach das'),
      a('Ich schaue nach.'),
      a('› [Tool: Bash]'),
      a('Zwischenstand:\n\nes läuft.'),
      a('› [Tool: Read]'),
    ])
    const ohne = ohneLaufAnfang(geladen, lauf(zug))
    expect(arten(ohne)).toEqual(['user', 'Alte Antwort.|› Bash', 'user'])
    expect(ohne[2]).toBe(geladen[2])
  })

  it('wartet, bis der Rückstand so weit ist wie die Mitschrift', () => {
    const geladen = transcriptItems([
      ...davor,
      u('Mach das'),
      a('Ich schaue nach.'),
      a('Zwischenstand:\n\nes läuft.'),
    ])
    expect(ohneLaufAnfang(geladen, lauf(zug.slice(0, 2)))).toBe(geladen)
    expect(ohneLaufAnfang(geladen, lauf(zug.slice(0, 5)))).toBe(geladen)
    expect(ohneLaufAnfang(geladen, lauf(zug))).toHaveLength(3)
    // Der Lauf ist inzwischen weiter als die Mitschrift: passt genauso.
    expect(
      ohneLaufAnfang(geladen, lauf([...zug, { type: 'text', text: 'Und weiter.' }])),
    ).toHaveLength(3)
  })

  it('rechnet eingeworfene Nachrichten zum Lauf', () => {
    const mitEinwurf: StreamEvent[] = [
      ...zug,
      { type: 'user_inject', text: 'Und noch das' },
      { type: 'text', text: 'Mache ich.' },
    ]
    const geladen = transcriptItems([
      ...davor,
      u('Mach das'),
      a('Ich schaue nach.'),
      a('Zwischenstand:\n\nes läuft.'),
      u('Und noch das'),
      a('Mache ich.'),
    ])
    expect(arten(ohneLaufAnfang(geladen, lauf(mitEinwurf)))).toEqual([
      'user',
      'Alte Antwort.|› Bash',
      'user',
    ])
  })

  it('lässt stehen, was nicht nachweislich im Lauf steht', () => {
    const neu = lauf([{ type: 'text', text: 'Etwas ganz anderes.' }])
    // Die Mitschrift endet noch mit dem vorigen Zug (die neue Nachricht ist noch nicht geschrieben).
    const alt = transcriptItems([...davor])
    expect(ohneLaufAnfang(alt, neu)).toBe(alt)
    // Nur Werkzeugaufrufe hinter der letzten Nachricht: nicht zu belegen.
    const nurWerkzeug = transcriptItems([u('Mach das'), a('› [Tool: Bash]')])
    expect(ohneLaufAnfang(nurWerkzeug, lauf(zug))).toBe(nurWerkzeug)
    // Abweichender Text.
    const anders = transcriptItems([u('Mach das'), a('Ich schaue mal nach.')])
    expect(ohneLaufAnfang(anders, lauf(zug))).toBe(anders)
    // Der Lauf zeigt noch nichts.
    const geladen = transcriptItems([u('Mach das'), a('Ich schaue nach.')])
    expect(ohneLaufAnfang(geladen, lauf([{ type: 'thinking_marker' }]))).toBe(geladen)
  })

  it('fasst keine hier gestreamte Antwort und keinen Hinweis an', () => {
    const live: ChatItem = {
      kind: 'bot',
      id: 'b-live',
      thinking: false,
      blocks: [{ t: 'text', text: 'Ich schaue nach.', streaming: false }],
    }
    const liste: ChatItem[] = [
      { kind: 'user', id: 'u1', text: 'Mach das', urls: [], editable: true },
      live,
    ]
    expect(ohneLaufAnfang(liste, lauf(zug))).toBe(liste)
  })
})
