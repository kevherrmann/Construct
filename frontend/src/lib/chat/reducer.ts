import { tk } from '@/lib/i18n'
import { produce } from 'immer'
import { helferNach } from './helfer'
import type { Block, BotItem, ChatItem, Helfer, StreamEvent } from './types'

// Baut aus den Stream-Events eines Laufs die Anzeige. Rein funktional: bei
// einem Reconnect spielt der Server den ganzen Lauf noch einmal ab, und die
// Anzeige entsteht einfach neu aus initialRun().

export interface RunState {
  /** Sprechblasen dieses Laufs — mehrere, wenn Nachrichten eingeworfen wurden. */
  items: ChatItem[]
  /** Write/Edit-Aufrufe dieses Zuges: tool-id → Pfad, ok = erfolgreich. */
  written: Record<string, { path: string; ok: boolean }>
  /** Helfer (Agent/Task) dieses Laufs, je mit der Sprechblase, in der er startete. */
  helfer: Helfer[]
  /** Zug fertig, claude wartet noch auf Hintergrundaufgaben. */
  nachlauf: boolean
  /** Werkzeuge dieses Zuges, die der Rechte-Modus abgelehnt hat (Namen). */
  verweigert: string[]
}

let seq = 0
export const newId = (p = 'i') => `${p}${++seq}-${Date.now().toString(36)}`

const botTurn = (): BotItem => ({
  kind: 'bot',
  id: newId('b'),
  blocks: [],
  thinking: true,
  ts: Date.now(),
})

export const initialRun = (): RunState => ({
  items: [botTurn()],
  written: {},
  helfer: [],
  nachlauf: false,
  verweigert: [],
})

function currentTurn(s: RunState): BotItem {
  const last = s.items[s.items.length - 1]
  if (last?.kind === 'bot') return last
  const t = botTurn()
  s.items.push(t)
  return t
}

/** Offenen Text-Block abschließen (Caret weg, Pfade werden verlinkt). */
function endText(turn: BotItem) {
  const last = turn.blocks[turn.blocks.length - 1]
  if (last?.t === 'text') last.streaming = false
}

const WRITE_TOOL = /^(Write|Edit|MultiEdit|NotebookEdit|write|edit)/i

export function toolPath(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const i = input as Record<string, unknown>
  return String(i.file_path ?? i.path ?? i.notebook_path ?? '')
}

export function skillUseLabel(input: unknown): string {
  if (!input || typeof input !== 'object') return ''
  const i = input as Record<string, unknown>
  return String(i.command ?? i.name ?? i.skill ?? Object.values(i)[0] ?? '').slice(0, 70)
}

export function skillFileName(p: string): string {
  const m = /skills\/([^/]+)\/SKILL\.md$/i.exec(p)
  return m ? m[1]! : (p.split('/').filter(Boolean).pop() ?? '')
}

/**
 * Wo die Werkzeugkarte mit dieser id steht: je Sprechblase die erste, als
 * [Blase, Block]. Gesucht wird im Zustand VOR dem Ändern, also in gewöhnlichen
 * Objekten. In produce() wäre jeder angefasste Block ein eigener Proxy: bei
 * 1000 Schritten kostete jedes Ergebnis über 1 ms, das Nachspielen eines
 * langen Laufs nach einem Abriss wuchs quadratisch (2000 Schritte: 3,5 s).
 */
function werkzeugStellen(state: RunState, id: string | undefined): [number, number][] {
  if (!id) return []
  const out: [number, number][] = []
  for (let i = 0; i < state.items.length; i++) {
    const item = state.items[i]!
    if (item.kind !== 'bot') continue
    const j = item.blocks.findIndex((x) => x.t === 'tool' && x.id === id)
    if (j >= 0) out.push([i, j])
  }
  return out
}

export function applyEvent(state: RunState, ev: StreamEvent): RunState {
  const s = applyBlocks(state, ev)
  const antwort = [...s.items].reverse().find((i) => i.kind === 'bot')?.id ?? ''
  const helfer = helferNach(s.helfer, ev, { antwort, nachlauf: s.nachlauf })
  return helfer === s.helfer ? s : { ...s, helfer }
}

const applyBlocks = (state: RunState, ev: StreamEvent): RunState => {
  const stellen =
    ev.type === 'tool_result' || ev.type === 'verweigert' ? werkzeugStellen(state, ev.id) : []
  /** Die Karten an diesen Stellen, im Entwurf: produce hat bis dahin nichts verschoben. */
  const karten = (s: RunState) =>
    stellen.flatMap(([i, j]) => {
      const item = s.items[i]
      const b = item?.kind === 'bot' ? item.blocks[j] : undefined
      return b?.t === 'tool' ? [b] : []
    })
  return produce(state, (s) => {
    switch (ev.type) {
      case 'text': {
        const turn = currentTurn(s)
        turn.thinking = false
        const last = turn.blocks[turn.blocks.length - 1]
        if (last?.t === 'text' && last.streaming) last.text += ev.text
        else turn.blocks.push({ t: 'text', text: ev.text, streaming: true })
        break
      }
      case 'user_inject': {
        const turn = currentTurn(s)
        endText(turn)
        turn.thinking = false
        s.items.push({
          kind: 'user',
          id: newId('u'),
          text: ev.text ?? '',
          urls: ev.urls ?? [],
          editable: false,
          ts: Date.now(),
        })
        s.items.push(botTurn())
        break
      }
      case 'thinking_marker': {
        const turn = currentTurn(s)
        turn.thinking = false
        if (!turn.blocks.some((b) => b.t === 'thinkmark')) turn.blocks.unshift({ t: 'thinkmark' })
        break
      }
      case 'tool': {
        const turn = currentTurn(s)
        turn.thinking = false
        endText(turn)
        const input = ev.input ?? {}
        const fp = toolPath(input)
        if (/^skill$/i.test(ev.name)) {
          turn.blocks.push({ t: 'skill', kind: 'used', label: skillUseLabel(input) })
        } else {
          if (/SKILL\.md$/i.test(fp))
            turn.blocks.push({ t: 'skill', kind: 'saved', label: skillFileName(fp) })
          turn.blocks.push({
            t: 'tool',
            id: ev.id,
            name: ev.name,
            input,
            ...(ev.parent ? { parent: ev.parent } : {}),
          })
        }
        // Ergebnisdateien: am Zugende als Zeile mit Links — man muss nicht im
        // Verlauf nach dem Pfad suchen. SKILL.md hat schon ihr Banner.
        if (ev.id && fp && WRITE_TOOL.test(ev.name) && !/SKILL\.md$/i.test(fp))
          s.written[ev.id] = { path: fp, ok: false }
        break
      }
      case 'tool_result': {
        for (const b of karten(s)) b.result = { content: ev.content ?? '', isError: !!ev.is_error }
        if (ev.id && s.written[ev.id]) s.written[ev.id]!.ok = !ev.is_error
        break
      }
      case 'verweigert': {
        for (const b of karten(s)) b.denied = true
        s.verweigert.push(ev.name)
        break
      }
      case 'stats': {
        const turn = currentTurn(s)
        turn.thinking = false
        endText(turn)
        turn.blocks.push({
          t: 'stats',
          durationMs: ev.duration_ms,
          out: ev.out,
          ctx: ev.ctx,
          model: ev.model,
        })
        const paths = [
          ...new Set(
            Object.values(s.written)
              .filter((w) => w.ok)
              .map((w) => w.path),
          ),
        ]
        s.written = {}
        if (paths.length) turn.blocks.push({ t: 'files', paths })
        // Am Zugende, nicht am Werkzeug: erst hier steht fest, dass Cody keinen
        // anderen Weg gefunden hat — und der Hinweis kommt nur einmal je Zug.
        if (s.verweigert.length)
          turn.blocks.push({ t: 'verweigert', names: [...new Set(s.verweigert)] })
        s.verweigert = []
        break
      }
      case 'nachlauf': {
        // Zug fertig, aber claude wartet noch auf eigene Hintergrundaufgaben.
        // Der Prozess bleibt offen; was der Hintergrund liefert, kommt als
        // neue Sprechblase (neuer_zug).
        s.nachlauf = true
        const turn = currentTurn(s)
        turn.thinking = false
        endText(turn)
        turn.blocks.push({
          t: 'note',
          note: {
            key: tk('Hintergrundaufgabe gestartet: {tasks}'),
            params: { tasks: (ev.tasks ?? []).join(' · ') },
          },
        })
        break
      }
      case 'ohne_chrome': {
        currentTurn(s).blocks.push({
          t: 'note',
          note: {
            key: tk(
              '🧩 Chrome-Werkzeuge fehlen in diesem Chat: CONSTRUCT ist nur mit dem alten Langzeit-Token angemeldet, und der kann kein Chrome. Zum Neu-Anmelden /login in den Chat schreiben (oder oben rechts auf 🔑 klicken) — dann ist Chrome wieder da.',
            ),
          },
        })
        break
      }
      case 'neuer_zug': {
        s.nachlauf = false
        const turn = currentTurn(s)
        endText(turn)
        turn.thinking = false
        s.items.push(botTurn())
        break
      }
      case 'nachlauf_ende':
        s.nachlauf = false
        if (ev.incomplete)
          currentTurn(s).blocks.push({
            t: 'note',
            note: { key: tk('Keine Abschlussmeldung erhalten. Bitte prüfe den Aufgabenstatus.') },
          })
        break
      case 'done': {
        const turn = currentTurn(s)
        turn.thinking = false
        endText(turn)
        break
      }
      case 'error': {
        const turn = currentTurn(s)
        turn.thinking = false
        endText(turn)
        turn.blocks.push({ t: 'error', message: ev.message })
        break
      }
      default:
        break
    }
  })
}

/** Hinweis an den laufenden Zug hängen (Reconnect, Gestoppt, …). */
export const addRunNote = (state: RunState, note: Block & { t: 'note' }): RunState =>
  produce(state, (s) => {
    const turn = currentTurn(s)
    turn.thinking = false
    endText(turn)
    turn.blocks.push(note)
  })
