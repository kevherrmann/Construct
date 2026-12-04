import { parseTs } from '@/lib/format'
import { newId } from './reducer'
import type { Block, BotItem, ChatItem, Schritt, TranscriptMessage } from './types'

// Geladener Verlauf (Transkript) → Sprechblasen. Das Transkript kennt je
// Werkzeugaufruf eine eigene Nachricht des Assistenten, die nur aus
// „› [Tool: Bash]“ besteht (server/core.py, extract_text). Eins zu eins
// gezeichnet waren das in langen Sessions vier von fünf Blasen: 2200 Blasen,
// 24 000 DOM-Elemente, drei Sekunden bis zum Bild. Darum wie im laufenden Chat:
// alles, was der Assistent zwischen zwei Nachrichten des Nutzers schreibt, ist
// EINE Blase, und aufeinanderfolgende Werkzeugaufrufe sind eine Zeile.
//
// Nachrichten des Nutzers bleiben unangetastet, je eine Blase in derselben
// Reihenfolge: daran hängen Bearbeiten (Text + wievielte, chat.ts resend) und
// der Sprung vom Ticket-Board (uuid).

const MARKE = /^› \[Tool: ([^\]]+)\]$/
const ZAUN = /^ {0,3}(`{3,}|~~~+)/

/** Text einer Assistenten-Nachricht → Textblöcke und Werkzeugzeilen. */
function bloeckeAus(text: string, ts: number | undefined): Block[] {
  const out: Block[] = []
  let zeilen: string[] = []
  // In einem Codeblock ist eine Zeile „› [Tool: …]“ Inhalt, kein Aufruf.
  let zaun = ''
  const spuelen = () => {
    const t = zeilen.join('\n').replace(/^\n+|\s+$/g, '')
    zeilen = []
    if (t.trim()) out.push({ t: 'text', text: t, streaming: false, ...(ts != null ? { ts } : {}) })
  }
  for (const zeile of text.split('\n')) {
    const z = ZAUN.exec(zeile)?.[1]
    if (z) {
      if (!zaun) zaun = z[0]!
      else if (z[0] === zaun) zaun = ''
    }
    const m = zaun ? null : MARKE.exec(zeile)
    if (!m) {
      zeilen.push(zeile)
      continue
    }
    spuelen()
    const schritt: Schritt = { name: m[1]!, ...(ts != null ? { ts } : {}) }
    const last = out[out.length - 1]
    if (last?.t === 'schritte') last.schritte.push(schritt)
    else out.push({ t: 'schritte', schritte: [schritt] })
  }
  spuelen()
  return out
}

/** Blöcke hintereinanderhängen; stoßen zwei Werkzeugzeilen aneinander, werden sie eine. */
function verbunden(a: Block[], b: Block[]): Block[] {
  const last = a[a.length - 1]
  const first = b[0]
  if (last?.t === 'schritte' && first?.t === 'schritte')
    return [
      ...a.slice(0, -1),
      { t: 'schritte', schritte: [...last.schritte, ...first.schritte] },
      ...b.slice(1),
    ]
  return [...a, ...b]
}

export function transcriptItems(msgs: TranscriptMessage[]): ChatItem[] {
  const out: ChatItem[] = []
  for (const m of msgs) {
    const ts = parseTs(m.ts)
    if (m.role === 'user') {
      out.push({
        kind: 'user',
        id: newId('u'),
        text: m.text,
        urls: [],
        editable: true,
        ts,
        uuid: m.uuid,
      })
      continue
    }
    const blocks = bloeckeAus(m.text, ts)
    if (!blocks.length) continue
    const last = out[out.length - 1]
    if (last?.kind === 'bot' && last.verlauf) last.blocks = verbunden(last.blocks, blocks)
    else out.push({ kind: 'bot', id: newId('b'), blocks, thinking: false, verlauf: true, ts })
  }
  return out
}

/**
 * Live-Tail: neue Nachrichten an den Verlauf hängen. Schreibt der Assistent
 * (in einem anderen Fenster, im Terminal) an seiner Antwort weiter, wächst die
 * letzte Blase, statt alle 3 s eine neue zu beginnen: nach dem Neuladen stünde
 * dieselbe Antwort sonst anders da als davor.
 *
 * Nur an eine Blase aus dem Transkript. Eine hier live gestreamte Antwort hat
 * ihre eigenen Blöcke (Werkzeugkarten mit Ergebnis); kommt danach von woanders
 * etwas dazu, beginnt eine neue Blase.
 */
export function verlaufAnhaengen(history: ChatItem[], msgs: TranscriptMessage[]): ChatItem[] {
  const neu = transcriptItems(msgs)
  if (!neu.length) return history
  const last = history[history.length - 1]
  const first = neu[0]!
  if (last?.kind === 'bot' && last.verlauf && first.kind === 'bot')
    return [
      ...history.slice(0, -1),
      { ...last, blocks: verbunden(last.blocks, first.blocks) },
      ...neu.slice(1),
    ]
  return [...history, ...neu]
}

const dicht = (t: string) => t.replace(/\s+/g, '')
/** Was Einträge an Text zeigen, in einer Zeile: Nachrichten des Nutzers
 *  eingeklammert, Werkzeuge außen vor (die kennt die Mitschrift nur als Namen). */
const textspur = (it: ChatItem): string | null =>
  it.kind === 'user'
    ? `\u0001${dicht(it.text)}\u0002`
    : it.kind === 'bot'
      ? it.blocks.map((b) => (b.t === 'text' ? dicht(b.text) : '')).join('')
      : null

/**
 * Verlauf ohne das Ende, das der laufende Lauf gleich selbst noch einmal zeigt.
 *
 * Wer an einen laufenden Lauf andockt (Session geöffnet, Seite neu geladen),
 * bekommt den Zug zweimal: die Mitschrift enthält, was davon schon geschrieben
 * ist, und der Server spielt den Lauf von vorn nach. Der Anfang der Antwort
 * stand darum doppelt da, einmal als geladene Blase und einmal live.
 *
 * Weggelassen wird nur, was nachweislich im Lauf steht: das längste Ende des
 * Verlaufs hinter einer Nachricht des Nutzers, dessen Text Zeichen für Zeichen
 * der Anfang des Laufs ist (Leerraum außen vor; eingeworfene Nachrichten zählen
 * mit). Passt nichts, weil der Rückstand noch nicht ganz da ist oder der Text
 * abweicht, bleibt der Verlauf, wie er ist: lieber doppelt als etwas verstecken.
 * Ein Ende nur aus Werkzeugaufrufen bleibt stehen, es ließe sich nicht belegen.
 */
export function ohneLaufAnfang(history: ChatItem[], lauf: ChatItem[]): ChatItem[] {
  let ziel = ''
  for (const it of lauf) ziel += textspur(it) ?? ''
  if (!ziel) return history
  let ende = ''
  let schnitt = -1
  for (let i = history.length - 1; i >= 0 && ende.length <= ziel.length; i--) {
    const it = history[i]!
    // Nur Geladenes: Hinweise und hier gestreamte Antworten gehören nicht dem Lauf.
    if (it.kind !== 'user' && !(it.kind === 'bot' && it.verlauf)) break
    if (it.kind === 'user' && ende && ziel.startsWith(ende)) schnitt = i + 1
    ende = textspur(it)! + ende
  }
  return schnitt < 0 ? history : history.slice(0, schnitt)
}

/**
 * Eine geladene Antwort dort teilen, wo die Firma dazwischen geschrieben hat.
 *
 * Der Chat sortiert die Zeilen der Firma nach Zeit zwischen die Nachrichten:
 * eine Zeile steht vor der ersten Nachricht, die jünger ist als sie. Seit eine
 * Blase mehrere Nachrichten des Assistenten enthält, rutschte eine Zeile aus
 * deren Mitte ans Ende der Blase. Darum wird die Blase genau an diesen Stellen
 * aufgetrennt: die Reihenfolge ist dieselbe wie mit einer Blase je Nachricht.
 *
 * `zeiten`: Zeiten der Firmenzeilen (ms), aufsteigend. Teilstücke behalten die
 * `id` der Antwort (daran hängt, ob ein Baustein schon beantwortet ist) und
 * bekommen `stueck` und die Zeit ihres ersten Blocks.
 */
export function teileAn(item: BotItem, zeiten: number[]): BotItem[] {
  if (!item.verlauf || !zeiten.length) return [item]
  const stuecke: Block[][] = [[]]
  let zi = 0
  /** Vor einem Block dieser Zeit: liegt eine Firmenzeile davor, beginnt ein neues Stück. */
  const grenze = (ts: number | undefined) => {
    if (ts == null) return
    let schnitt = false
    while (zi < zeiten.length && zeiten[zi]! < ts) {
      schnitt = true
      zi++
    }
    if (schnitt && stuecke[stuecke.length - 1]!.length) stuecke.push([])
  }
  for (const b of item.blocks) {
    if (b.t !== 'schritte') {
      grenze(b.t === 'text' ? b.ts : undefined)
      stuecke[stuecke.length - 1]!.push(b)
      continue
    }
    // Eine Werkzeugzeile fasst mehrere Nachrichten zusammen: auch sie kann
    // mittendrin aufgehen.
    for (const sch of b.schritte) {
      grenze(sch.ts)
      const st = stuecke[stuecke.length - 1]!
      const last = st[st.length - 1]
      if (last?.t === 'schritte') last.schritte.push(sch)
      else st.push({ t: 'schritte', schritte: [sch] })
    }
  }
  if (stuecke.length === 1) return [item]
  return stuecke.map((blocks, i) => {
    if (i === 0) return { ...item, blocks }
    const erster = blocks[0]
    const ts =
      erster?.t === 'text' ? erster.ts : erster?.t === 'schritte' ? erster.schritte[0]?.ts : item.ts
    return { ...item, blocks, stueck: i, ts }
  })
}

/** Verlauf, in dem jede geladene Antwort an den Zeilen der Firma geteilt ist.
 *  Ohne Firmenzeilen dieselbe Liste (keine neuen Objekte: der Chat zeichnet nicht neu). */
export function mitFirmaGeteilt(items: ChatItem[], zeiten: number[]): ChatItem[] {
  if (!zeiten.length) return items
  let geteilt = false
  const out = items.flatMap((it) => {
    if (it.kind !== 'bot' || !it.verlauf) return [it]
    const st = teileAn(it, zeiten)
    if (st.length > 1) geteilt = true
    return st
  })
  return geteilt ? out : items
}

/** Werkzeugzeile zum Anzeigen: je Werkzeug, wie oft, in der Reihenfolge des ersten Aufrufs. */
export function schritteText(schritte: Schritt[]): string {
  const zahl = new Map<string, number>()
  for (const s of schritte) zahl.set(s.name, (zahl.get(s.name) ?? 0) + 1)
  return [...zahl].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(' · ')
}
