import { trServer } from '@/lib/serverText'
import i18n from 'i18next'
import { tk } from '@/lib/i18n'
import { create } from 'zustand'
import type { SessionDetail, SessionInfo } from '@/api/chat'
import { uebergabenKey, type Uebergabe } from '@/api/team'
import { ApiError, apiGet, apiPost } from '@/lib/api'
import { addRunNote, applyEvent, initialRun, newId, type RunState } from '@/lib/chat/reducer'
import { SseParser } from '@/lib/chat/sse'
import { aufholer, wartezeit } from '@/lib/chat/aufholen'
import { ohneLaufAnfang, transcriptItems, verlaufAnhaengen } from '@/lib/chat/verlauf'
import {
  DEFAULT_EFFORT,
  DEFAULT_MODEL,
  EFFORTS,
  MODES,
  successor,
  type Effort,
  type Mode,
} from '@/lib/chat/models'
import type { BotItem, ChatItem, NoteText, SysBody, TranscriptMessage } from '@/lib/chat/types'
import { queryClient } from '@/lib/queryClient'
import { getItem, setItem } from '@/lib/storage'
import { useSettings } from './settings'
import { say } from '@/lib/audio'
import { speakableText } from '@/lib/chat/speak'

// Mehrere parallele Unterhaltungen (wie mehrere Terminals): jede hat EIGENEN
// Zustand — Session, laufender Stream, Warteschlange, Verlauf. Wechseln blendet
// nur um; die laufende Antwort einer anderen Session läuft im Hintergrund weiter.

export interface Attachment {
  path: string
  url: string
  name: string
}

interface Queued {
  model: string
  text: string
  images: string[]
  urls: string[]
}

export interface Conv {
  key: string
  sessionId: string | null
  cwd: string | null
  /** An DIESE Session gebunden; neue erben die zuletzt gewählte Vorgabe. */
  model: string
  /** Womit zuletzt WIRKLICH geantwortet wurde (Statuszeile). */
  lastModel: string
  /** Auswahl beim Start; bei fremden Läufen unbekannt. */
  runModel?: string
  busy: boolean
  /** Zug fertig, aber claude wartet noch auf eigene Hintergrundaufgaben. */
  nachlauf: boolean
  runId: string | null
  /** Erst ab dieser Ereignis-Position abspielen: gesetzt, wenn diese Ansicht an einen
   *  schon laufenden Prozess angedockt hat (sonst stünden dessen frühere Züge doppelt da). */
  streamAb: number | null
  stopReq: boolean
  queue: Queued[]
  pending: Attachment[]
  background: number
  awaitingReport: boolean
  reportStatus: 'blocked' | 'missing' | null
  syncError: boolean
  loadingHistory: boolean
  /** Claude: Byteposition, Hermes: Nachrichten-ID. */
  fileOffset: number | null
  history: ChatItem[]
  /** Anzeige des laufenden Laufs — wird bei jedem Reconnect aus dem Replay neu gebaut. */
  run: RunState | null
  /** Beim Bearbeiten abgezweigt: diese alte Sitzung kommt ins Archiv, sobald
   *  die neue ihre ID hat. */
  forkedFrom: string | null
}

interface ChatStore {
  convs: Record<string, Conv>
  activeKey: string | null
  mode: Mode
  effort: Effort
  /** Ordner-Auswahl unten; gilt ab dem ersten Senden fest für die Session. */
  folder: string | null
  /** Zähler: steigt, wenn das Eingabefeld den Fokus zurückbekommen soll. */
  focusTick: number
  /** Zähler: steigt, wenn der Chat ans Ende springen soll, auch wenn man gerade
   *  weiter oben liest (eigene Nachricht, Befehl). Sonst folgt er nur von unten. */
  endeTick: number

  active: () => Conv | undefined
  newSession: () => void
  activate: (key: string) => void
  openSession: (s: SessionInfo, runningRunId?: string) => Promise<void>
  /** jetzt: läuft Cody gerade, erst den Zug abbrechen und dann senden (Strg+Enter).
   *  hinten: läuft Cody gerade, erst nach dem Ende des Laufs senden (Alt+Enter). */
  send: (text: string, opts?: { jetzt?: boolean; hinten?: boolean }) => Promise<void>
  resend: (itemId: string, text: string) => void
  zumEnde: () => void
  stop: () => void
  removeQueued: (i: number) => void
  clear: () => void
  addSys: (sys: SysBody) => void
  addNote: (note: NoteText) => void
  setModel: (v: string) => void
  setMode: (v: string) => void
  setEffort: (v: string) => void
  setFolder: (path: string) => void
  addPending: (a: Attachment, key?: string) => void
  removePending: (i: number) => void
  pollTail: () => Promise<void>
  forgetSession: (sessionId: string) => void
}

const workspace = () => useSettings.getState().boot.workspace

/** Ab dieser Länge des wachsenden Textblocks zeichnet das Streaming seltener:
 *  bei 20 KB kostet ein Durchgang durch Markdown und Hervorhebung über 5 ms. */
const LANG_AB = 8000
const LANG_TAKT_MS = 100
/** So lange nichts Neues im Rückstand: er ist durch (aufholen.ts). */
const AUFHOLEN_STILLE_MS = 250

/** Noch nie etwas gewählt → Opus 5.5. Ein bewusst gewähltes "Standard" ist '' und bleibt es. */
export const storedModel = () => successor(getItem('mxmodel') ?? DEFAULT_MODEL)
const storedEffort = (): Effort => {
  const v = getItem('mxeffort')
  return v != null && EFFORTS.some((e) => e.v === v) ? (v as Effort) : DEFAULT_EFFORT
}
const storedMode = (): Mode => {
  const v = getItem('mxmode')
  return MODES.some((m) => m.v === v) ? (v as Mode) : 'bypassPermissions'
}

function makeConv(opts: Partial<Conv> = {}): Conv {
  return {
    key: newId('conv'),
    sessionId: null,
    cwd: null,
    model: storedModel(),
    lastModel: '',
    busy: false,
    nachlauf: false,
    runId: null,
    streamAb: null,
    stopReq: false,
    queue: [],
    pending: [],
    fileOffset: null,
    background: 0,
    awaitingReport: false,
    reportStatus: null,
    syncError: false,
    loadingHistory: false,
    history: [],
    run: null,
    forkedFrom: null,
    ...opts,
  }
}

const note = (key: string, center = false): ChatItem => ({
  kind: 'note',
  id: newId('n'),
  note: { key },
  center,
})

const ladefehler = tk('Verlauf nicht geladen. Zum Wiederholen die Session erneut auswählen.')

const refreshLists = () => {
  void queryClient.invalidateQueries({ queryKey: ['sessions'] })
}

// Streams laufen außerhalb von React; AbortController je Unterhaltung.
const streamCtrl = new Map<string, AbortController>()

export const useChat = create<ChatStore>((set, get) => {
  const patch = (key: string, p: Partial<Conv> | ((c: Conv) => Partial<Conv>)) =>
    set((s) => {
      const c = s.convs[key]
      if (!c) return s
      return { convs: { ...s.convs, [key]: { ...c, ...(typeof p === 'function' ? p(c) : p) } } }
    })
  const conv = (key: string) => get().convs[key]

  const polling = new Set<string>()
  function finishRun(key: string, offset: number | null = null) {
    const c = conv(key)
    if (!c) return
    streamCtrl.delete(key)
    patch(key, {
      history: [...c.history, ...(c.run?.items ?? [])],
      run: null,
      runId: null,
      runModel: undefined,
      streamAb: null,
      busy: false,
      nachlauf: false,
      stopReq: false,
      // Nicht bis zum ersten Poll warten: die nächste Antwort kann schon da sein.
      fileOffset: offset,
      background: c.sessionId?.startsWith('hermes-') ? c.background : 0,
    })
    if (get().activeKey === key) set((s) => ({ focusTick: s.focusTick + 1 }))
    refreshLists()
    void queryClient.invalidateQueries({ queryKey: ['usage'] })
    void queryClient.invalidateQueries({ queryKey: ['auth-status'] })
    const next = conv(key)?.queue[0]
    if (next) {
      patch(key, (cc) => ({ queue: cc.queue.slice(1) }))
      void runSend(key, next)
    }
  }

  // Wer gerade auf den nächsten Verbindungsversuch wartet, je Unterhaltung:
  // der Stop-Knopf, „wieder online“ und das Zurückkehren ins Fenster wecken ihn.
  const wecker = new Map<string, () => void>()
  const pause = (key: string, ms: number) =>
    new Promise<void>((resolve) => {
      const sichtbar = () => {
        if (!document.hidden) fertig()
      }
      const fertig = () => {
        clearTimeout(id)
        wecker.delete(key)
        removeEventListener('online', fertig)
        document.removeEventListener('visibilitychange', sichtbar)
        resolve()
      }
      const id = setTimeout(fertig, ms)
      wecker.set(key, fertig)
      addEventListener('online', fertig)
      document.addEventListener('visibilitychange', sichtbar)
    })

  // Dockt an conv.runId an: spielt erst den Backlog nach, dann live — und
  // verbindet sich bei Aussetzern (Reload, Schlaf, Netz) neu. Der Lauf selbst
  // läuft serverseitig weiter.
  //
  // `geladen`: der Verlauf kommt frisch aus der Mitschrift und enthält schon den
  // Anfang dieses Laufs. Sobald der Rückstand ihn zeigt, fliegt er dort heraus
  // (lib/chat/verlauf.ts, ohneLaufAnfang), sonst stünde er doppelt da.
  async function consumeRun(key: string, geladen = false) {
    let finished = false
    let offset: number | null = null
    // Der Rückstand kommt in den ersten Paketen: danach nicht bei jedem Bild weiter vergleichen.
    let abgleich = geladen ? 40 : 0
    // Was vom Lauf zuletzt verlässlich zu sehen war (ohne Abriss-Hinweis). Bleibt
    // über fehlgeschlagene Versuche stehen: sonst wäre bei jedem Ausfall, der
    // länger als einen Versuch dauert, die ganze Antwort weg (lib/chat/aufholen.ts).
    let stand: RunState | null = null
    let fehlversuche = 0
    while (!finished) {
      const c = conv(key)
      if (!c?.runId || c.stopReq) break
      // Bei jedem (Re)Connect frisch aus dem Replay aufbauen. Ab einer gemerkten
      // Position weiterzulesen (?ab=) ginge nur, wenn der Server zu jedem Ereignis
      // seine Position mitschickte: er fasst Text-Ereignisse zusammen, und nach
      // einem Neustart baut er die Liste unter derselben Lauf-ID neu auf.
      let rs = initialRun()
      const holt = aufholer(stand)
      let empfangen = 0
      const beginn = Date.now()
      let frame = 0
      let uhr: ReturnType<typeof setTimeout> | undefined
      let stille: ReturnType<typeof setTimeout> | undefined
      // Länge des Textblocks, der gerade wächst: jedes Zeichnen setzt ihn ganz
      // neu (Markdown, Hervorhebung, Bereinigung), lange Antworten werden so
      // pro Bild teurer. Ab LANG_AB wird darum seltener gezeichnet.
      let blockLaenge = 0
      // Ein noch geplantes Zeichnen immer mit abbestellen: sonst feuerte es
      // nach finishRun und schrieb die fertige Antwort zurück in den Lauf —
      // sie stand dann doppelt da (Verlauf + Lauf), bis zur nächsten Nachricht.
      // Trat auf, wenn letzter Text und "done" im selben Paket kamen und der
      // Browser Bilder spät aufbaut (WebKitGTK, schnelle lokale Modelle).
      // Solange der Rückstand den alten Stand nicht eingeholt hat, bleibt der
      // alte stehen; `immer` zeigt trotzdem (Lauf zu Ende, Lauf gibt es nicht mehr).
      const flush = (immer = false) => {
        if (frame) cancelAnimationFrame(frame)
        clearTimeout(uhr)
        frame = 0
        uhr = undefined
        if (!holt.fertig && !immer) return
        holt.aufgeben()
        clearTimeout(stille)
        const lauf = rs
        patch(key, (cc) => {
          if (abgleich <= 0) return { run: lauf }
          abgleich--
          const history = ohneLaufAnfang(cc.history, lauf.items)
          if (history === cc.history) return { run: lauf }
          abgleich = 0
          return { run: lauf, history }
        })
      }
      // Viele kleine Text-Deltas: höchstens einmal pro Bild zeichnen, bei
      // langen Antworten höchstens alle LANG_TAKT_MS.
      const schedule = () => {
        if (frame || uhr || !holt.fertig) return
        if (blockLaenge > LANG_AB) uhr = setTimeout(flush, LANG_TAKT_MS)
        else frame = requestAnimationFrame(() => flush())
      }
      // Kommt eine Weile nichts mehr, ist der Rückstand durch. Ist der Lauf dann
      // kürzer als vorher (der Server hat ihn nach einem Neustart aus der
      // Mitschrift neu aufgebaut), gilt er trotzdem. Kam gar nichts, bleibt der
      // alte Stand, nur ohne den Hinweis: die Verbindung steht ja wieder.
      const ruhe = () => {
        if (holt.fertig) return
        if (empfangen) flush(true)
        else if (stand) patch(key, { run: stand })
      }
      if (!stand) patch(key, { run: rs })
      const ctrl = new AbortController()
      streamCtrl.set(key, ctrl)
      let watchdog: ReturnType<typeof setTimeout> | undefined
      const bump = () => {
        clearTimeout(watchdog)
        watchdog = setTimeout(() => ctrl.abort('idle'), 40000)
      }
      let dropped = false
      try {
        bump()
        const ab = c.streamAb != null ? `?ab=${c.streamAb}` : ''
        const res = await fetch(`/api/stream/${encodeURIComponent(c.runId)}${ab}`, {
          signal: ctrl.signal,
        })
        if (res.status === 404) {
          rs = addRunNote(stand ?? rs, {
            t: 'note',
            note: {
              key: tk('⚠ Lauf nicht mehr verfügbar (zu alt/aufgeräumt). Schick einfach nochmal.'),
            },
          })
          flush(true)
          clearTimeout(watchdog)
          finished = true
          break
        }
        // Jede andere Fehlerantwort (Server fährt gerade hoch, Proxy) ist ein
        // Abriss wie jeder andere: nichts lesen, nichts überschreiben, neu versuchen.
        if (!res.ok || !res.body) throw new Error(`stream ${res.status}`)
        if (!holt.fertig) stille = setTimeout(ruhe, AUFHOLEN_STILLE_MS)
        const reader = res.body.getReader()
        const dec = new TextDecoder()
        const parser = new SseParser()
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          bump()
          // Ein Paket kann hunderte Ereignisse tragen (Rückstand nach dem Neuladen
          // einer laufenden Session): einmal am Ende in den Store, nicht je Ereignis.
          let zeichnen = false
          for (const ev of parser.push(dec.decode(value, { stream: true }))) {
            empfangen++
            rs = applyEvent(rs, ev)
            switch (ev.type) {
              case 'session': {
                // Nach dem Bearbeiten läuft eine abgezweigte Sitzung weiter —
                // das Original ins Archiv, damit die Liste nicht doppelt ist.
                // Es bleibt dort erhalten, falls man zurück will.
                const old = conv(key)?.forkedFrom
                patch(key, { sessionId: ev.session_id, forkedFrom: null })
                if (old && old !== ev.session_id)
                  void apiPost(`/api/sessions/${encodeURIComponent(old)}/archive`, {
                    archived: true,
                  })
                    .catch(() => {})
                    .finally(refreshLists)
                else refreshLists()
                break
              }
              case 'tickets':
                // Ein Commit ist als Karte aufs Board gekommen.
                void queryClient.invalidateQueries({ queryKey: ['tickets'] })
                break
              case 'firma':
                // Die Aufgabe ist an die Firma gegangen: ihre Nachrichten erscheinen im Chat.
                void queryClient.invalidateQueries({ queryKey: ['team'] })
                break
              case 'firma_aus':
                // Nicht angekommen, der Team-Modus war aus: Hinweis unter der Antwort.
                queryClient.setQueryData<Uebergabe[]>(uebergabenKey(ev.session_id), (alt = []) => [
                  ...alt.filter((u) => u.id !== ev.uebergabe.id),
                  ev.uebergabe,
                ])
                break
              case 'stats':
                if (ev.model) patch(key, { lastModel: ev.model })
                break
              case 'background':
                patch(key, { background: ev.count })
                break
              case 'nachlauf':
                // Prozess bleibt offen, der Nutzer darf tippen (geht per inject
                // in denselben Prozess).
                patch(key, { nachlauf: true, busy: false, background: ev.tasks?.length ?? 0 })
                break
              case 'neuer_zug':
                patch(key, { nachlauf: false, busy: true })
                break
              case 'nachlauf_ende':
                patch(key, { nachlauf: false })
                break
              case 'done': {
                if (ev.session_id) patch(key, { sessionId: ev.session_id })
                if (!conv(key)?.nachlauf) {
                  finished = true
                  offset = ev.offset ?? null
                  patch(key, {
                    background: ev.background ?? 0,
                    awaitingReport: !!ev.pending,
                    reportStatus: ev.reportStatus ?? null,
                    syncError: !!ev.sync_error,
                  })
                }
                const st = useSettings.getState()
                const turn = [...rs.items].reverse().find((i): i is BotItem => i.kind === 'bot')
                if (st.settings.tts.auto && get().activeKey === key && turn)
                  void say(speakableText(turn.blocks), { owner: turn.id }).catch(() => {})
                break
              }
              case 'error':
                finished = true
                break
              // Der Server sagt ausdruecklich: Lauf vorbei. Ohne das galt ein
              // im Nachlauf beendeter Lauf als abgerissen, und das Andocken
              // lief in einer Schleife (Verlauf leer, neu, leer …).
              case 'closed':
                finished = true
                break
            }
            if (ev.type === 'text') {
              blockLaenge += ev.text.length
              schedule()
            } else {
              blockLaenge = 0
              zeichnen = true
            }
          }
          if (zeichnen) flush()
          // Rückstand: nach jedem Paket nachsehen, ob der alte Stand eingeholt ist.
          if (!holt.fertig) {
            clearTimeout(stille)
            if (holt.pruefen(rs)) flush()
            else stille = setTimeout(ruhe, AUFHOLEN_STILLE_MS)
          }
        }
        clearTimeout(stille)
        clearTimeout(watchdog)
        // Zu Ende gelaufen: was da ist, gilt. Nur abgerissen: zeigen, falls der
        // alte Stand schon eingeholt war — ein halber Rückstand wäre ein Rückschritt.
        flush(finished)
        if (!finished && !conv(key)?.stopReq) dropped = true // Stream zu, Lauf nicht fertig
      } catch {
        clearTimeout(stille)
        clearTimeout(watchdog)
        // Was schon angekommen ist, noch zeigen — und ein geplantes Zeichnen
        // abbestellen, bevor finishRun den Lauf in den Verlauf schiebt.
        flush()
        if (conv(key)?.stopReq) finished = true
        else dropped = true
      }
      if (dropped && !conv(key)?.stopReq) {
        if (holt.fertig || !stand) stand = rs
        // Ein Versuch, der lange hielt, war eine gute Verbindung: von vorn zählen.
        if (empfangen && Date.now() - beginn > 10_000) fehlversuche = 0
        fehlversuche++
        if (get().activeKey === key)
          patch(key, {
            run: addRunNote(stand, {
              t: 'note',
              note: { key: tk('… Verbindung verloren – dock wieder an …') },
            }),
          })
        // Erst nach 1 s, dann immer seltener: ist der Server länger weg, fragte
        // ein offenes Fenster sonst jede Sekunde nach, die ganze Nacht.
        await pause(key, wartezeit(fehlversuche))
      }
    }
    const c = conv(key)
    if (c?.stopReq && c.run)
      patch(key, { run: addRunNote(c.run, { t: 'note', note: { key: tk('⏹ Gestoppt.') } }) })
    finishRun(key, offset)
  }

  // Startet einen entkoppelten Lauf: POST holt die run_id, dann dockt consumeRun an.
  interface Edit {
    /** Ursprünglicher Text der bearbeiteten Nachricht und wievielte mit diesem Text. */
    text: string
    occurrence: number
  }

  async function runSend(key: string, { text, images, urls, model }: Queued, edit?: Edit) {
    const c0 = conv(key)
    if (!c0) return
    // cwd beim ersten Senden festschreiben, damit parallele Sessions stabil bleiben.
    const cwd = c0.cwd ?? get().folder ?? workspace()
    const user: ChatItem = {
      kind: 'user',
      id: newId('u'),
      text,
      urls,
      editable: true,
      ts: Date.now(),
    }
    patch(key, {
      busy: true,
      runModel: model,
      stopReq: false,
      background: 0,
      awaitingReport: false,
      reportStatus: null,
      cwd,
      history: [...c0.history, user],
    })
    try {
      const j = await apiPost<{
        run_id?: string
        session_id?: string | null
        forked_from?: string | null
        rewound?: boolean | null
        joined?: boolean
        ab?: number
        error?: string
      }>('/api/chat', {
        message: text,
        session_id: c0.sessionId,
        images,
        cwd,
        mode: get().mode,
        effort: get().effort,
        model,
        edit,
      })
      if (!j.run_id) throw new Error(j.error ?? 'keine run_id')
      patch(key, (c) =>
        j.forked_from
          ? // Abgezweigt: die neue Sitzungs-ID kommt gleich mit dem Stream.
            { runId: j.run_id!, sessionId: null, forkedFrom: j.forked_from }
          : j.joined
            ? // Der Server hat die Nachricht in einen schon laufenden Prozess dieser
              // Sitzung gegeben (z. B. aus einem anderen Fenster gestartet).
              {
                runId: j.run_id!,
                runModel: undefined,
                sessionId: j.session_id ?? c.sessionId,
                streamAb: j.ab ?? null,
              }
            : { runId: j.run_id!, sessionId: j.session_id ?? c.sessionId, streamAb: null },
      )
      if (edit && j.rewound === false)
        patch(key, (c) => ({
          history: [
            ...c.history.slice(0, -1),
            {
              kind: 'note',
              id: newId('n'),
              note: {
                key: tk(
                  'Zurückspulen ging hier nicht — Cody kennt die vorige Fassung noch und antwortet im selben Verlauf.',
                ),
              },
            },
            ...c.history.slice(-1),
          ],
        }))
    } catch (e) {
      const err = e as Error & { status?: number }
      const failed: BotItem = {
        kind: 'bot',
        id: newId('b'),
        thinking: false,
        ts: Date.now(),
        blocks: [
          {
            t: 'error',
            message: i18n.t(tk('⚠ Konnte Anfrage nicht starten: {e}'), {
              // Die Meldung des Servers hat Vorrang; nur ein nacktes 401 wird erklärt.
              e:
                err.status === 401 && /^401\b/.test(err.message)
                  ? i18n.t(tk('Nicht angemeldet (Passwort?)'))
                  : trServer(err.message),
            }),
          },
        ],
      }
      patch(key, (c) => ({ history: [...c.history, failed] }))
      // Ohne neue Laufmarke würde der nächste Poll direkt ans Dateiende springen.
      finishRun(key, c0.fileOffset)
      return
    }
    await consumeRun(key)
  }

  const first = makeConv({
    history: [note(tk('⌁ Neue Session — Ordner unten wählbar, dann schreib los ⌁'), true)],
  })

  return {
    convs: { [first.key]: first },
    activeKey: first.key,
    mode: storedMode(),
    effort: storedEffort(),
    folder: null,
    focusTick: 0,
    endeTick: 0,

    active: () => {
      const k = get().activeKey
      return k ? get().convs[k] : undefined
    },

    newSession() {
      const c = makeConv({
        history: [note(tk('⌁ Neue Session — Ordner unten wählbar, dann schreib los ⌁'), true)],
      })
      set((s) => ({
        convs: { ...s.convs, [c.key]: c },
        activeKey: c.key,
        // Neue Session beginnt im Arbeitsordner, nicht im Ordner der zuletzt
        // angesehenen — sonst landete die nächste Nachricht unbemerkt dort.
        folder: workspace() || s.folder,
        focusTick: s.focusTick + 1,
      }))
      refreshLists()
    },

    activate(key) {
      const c = conv(key)
      if (!c) return
      set({ activeKey: key, folder: c.cwd ?? (workspace() || get().folder) })
    },

    async openSession(s, runningRunId) {
      // Läuft diese Session schon hier (offen / gerade am Antworten)? Dann nur
      // wieder einblenden — Stream und Verlauf bleiben unangetastet.
      const existing = Object.values(get().convs).find((c) => c.sessionId === s.id)
      const firstItem = existing?.history[0]
      const retry =
        existing &&
        !existing.busy &&
        !existing.loadingHistory &&
        existing.history.length === 1 &&
        firstItem?.kind === 'note' &&
        firstItem.note.key === ladefehler
      if (existing && !retry) {
        get().activate(existing.key)
        refreshLists()
        return
      }
      const cwd = s.cwd || workspace()
      const c = makeConv({
        ...existing,
        sessionId: s.id,
        loadingHistory: true,
        cwd,
        history: [note(tk('⟲ Lade Verlauf …'))],
        // Läuft serverseitig noch ein Lauf (z. B. nach Reload)? Dann nach dem
        // Verlauf live wieder andocken (Backlog-Replay + weiter live).
        runId: runningRunId ?? null,
        busy: !!runningRunId,
      })
      set((st) => ({ convs: { ...st.convs, [c.key]: c }, activeKey: c.key, folder: cwd }))
      let j: Partial<SessionDetail> = {}
      let failed = false
      try {
        j = await apiGet<SessionDetail>(
          `/api/sessions/${encodeURIComponent(s.project)}/${encodeURIComponent(s.id)}`,
        )
      } catch {
        failed = true
      }
      const items = transcriptItems(j.messages ?? [])
      patch(c.key, (now) => {
        // Nur den Ladehinweis ersetzen. Nach /clear ist auch er schon weg.
        if (now.history[0] !== c.history[0]) return { loadingHistory: false }
        const neu = now.history.slice(1)
        const history = [...items, ...neu]
        return {
          ...(j.model && !neu.length && now.model === c.model
            ? { model: successor(j.model), lastModel: j.model }
            : {}),
          loadingHistory: false,
          ...(!runningRunId && !neu.length
            ? {
                fileOffset: j.offset ?? 0,
                syncError: j.offset == null,
                background: j.background ?? 0,
                awaitingReport: !!j.pending,
                reportStatus: j.reportStatus ?? null,
              }
            : {}),
          history:
            history.length || runningRunId
              ? history
              : [note(failed ? ladefehler : tk('(leere Session)'))],
        }
      })
      refreshLists()
      if (runningRunId) await consumeRun(c.key, true)
    },

    async send(text, opts) {
      const c = get().active()
      if (!c) return
      const { pending } = c
      const images = pending.map((p) => p.path)
      const urls = pending.map((p) => p.url)
      if (!text && !images.length) return
      patch(c.key, { pending: [] })
      // Hinten anstellen: kommt erst dran, wenn der Lauf ganz vorbei ist, auch
      // nach dem Nachlauf (die Aufgabe wartet dort noch auf ihren Hintergrund).
      // Ein Einwurf kann das Modell nicht wechseln. Die Auswahl beim Senden gilt.
      const message = { text, images, urls, model: c.model }
      if ((opts?.hinten || c.runModel !== c.model) && (c.busy || c.nachlauf || c.runId)) {
        patch(c.key, (cc) => ({ queue: [...cc.queue, message] }))
        return
      }
      if (c.busy || c.nachlauf) {
        // Die Nachricht zuerst direkt in den laufenden Prozess einwerfen.
        if (c.runId) {
          try {
            await apiPost(`/api/inject/${encodeURIComponent(c.runId)}`, {
              message: text,
              images,
              urls,
              jetzt: !!opts?.jetzt,
            })
            const now = conv(c.key)
            if (now?.runId === c.runId && now.nachlauf)
              patch(c.key, { nachlauf: false, busy: true })
            return
          } catch (e) {
            // Nur 409 garantiert, dass der Server nichts eingeworfen hat.
            if (!(e instanceof ApiError && e.status === 409)) {
              patch(c.key, (cc) => ({
                history: [
                  ...cc.history,
                  {
                    kind: 'note',
                    id: newId('n'),
                    note: {
                      key: tk('⚠ Zustellung unklar. Bitte vor erneutem Senden prüfen: {text}'),
                      params: {
                        text: [text, ...pending.map((p) => p.name || p.url)]
                          .filter(Boolean)
                          .join(' · '),
                      },
                    },
                  },
                ],
              }))
              return
            }
          }
        }
        // finishRun kann die Queue inzwischen schon abgearbeitet haben.
        const now = conv(c.key)
        if (!now) return
        if (now.busy || now.nachlauf || now.runId) {
          patch(c.key, (cc) => ({ queue: [...cc.queue, message] }))
          return
        }
      }
      await runSend(c.key, message)
    },

    // Bearbeiten & neu senden: Cody macht ab genau dieser Stelle weiter, als
    // hätte es die alte Fassung nie gegeben — der Server zweigt die Sitzung
    // davor ab (--resume-session-at). Darum verschwindet hier auch alles
    // darunter, nicht nur die Antwort.
    resend(itemId, text) {
      const c = get().active()
      if (!c || c.busy || !text.trim()) return
      const idx = c.history.findIndex((i) => i.id === itemId)
      const item = c.history[idx]
      if (idx < 0 || item?.kind !== 'user') return
      const occurrence = c.history
        .slice(0, idx)
        .filter((i) => i.kind === 'user' && i.text.trim() === item.text.trim()).length
      patch(c.key, { history: c.history.slice(0, idx) })
      get().zumEnde()
      void runSend(
        c.key,
        { text: text.trim(), images: [], urls: [], model: c.model },
        c.sessionId ? { text: item.text, occurrence } : undefined,
      )
    },

    zumEnde() {
      set((s) => ({ endeTick: s.endeTick + 1 }))
    },

    stop() {
      const c = get().active()
      if (!c?.runId) return
      patch(c.key, { stopReq: true, queue: [] })
      void fetch(`/api/stop/${encodeURIComponent(c.runId)}`, { method: 'POST' }).catch(() => {})
      streamCtrl.get(c.key)?.abort('user')
      // Wartet er gerade auf den nächsten Verbindungsversuch: nicht erst danach stoppen.
      wecker.get(c.key)?.()
    },

    removeQueued(i) {
      const c = get().active()
      if (c) patch(c.key, { queue: c.queue.filter((_, j) => j !== i) })
    },

    clear() {
      const c = get().active()
      if (c) patch(c.key, { history: [] })
    },

    addSys(sys) {
      const c = get().active()
      if (c) patch(c.key, { history: [...c.history, { kind: 'sys', id: newId('s'), sys }] })
    },

    addNote(n) {
      const c = get().active()
      if (c) patch(c.key, { history: [...c.history, { kind: 'note', id: newId('n'), note: n }] })
    },

    // Gilt für die AKTIVE Session und wird Vorgabe für neue.
    setModel(v) {
      const c = get().active()
      if (c) patch(c.key, { model: v })
      setItem('mxmodel', v)
    },

    setMode(v) {
      const m = MODES.find((x) => x.v === v)?.v ?? 'bypassPermissions'
      setItem('mxmode', m)
      set({ mode: m })
    },

    setEffort(v) {
      const e = EFFORTS.find((x) => x.v === v)?.v ?? ''
      setItem('mxeffort', e)
      set({ effort: e })
    },

    setFolder(path) {
      set({ folder: path })
    },

    addPending(a, key = get().activeKey ?? undefined) {
      if (key) patch(key, (c) => ({ pending: [...c.pending, a] }))
    },

    removePending(i) {
      const c = get().active()
      if (c) patch(c.key, { pending: c.pending.filter((_, j) => j !== i) })
    },

    // Nur ein Abruf pro Unterhaltung. Während eines Hermes-Streams werden
    // nur die Helfer gezählt, nicht parallel die gestreamten Texte angehängt.
    async pollTail() {
      const c = get().active()
      if (!c?.sessionId || c.loadingHistory || c.nachlauf || document.hidden || polling.has(c.key))
        return
      const sid = c.sessionId
      if (sid.startsWith('llm-')) return
      const statusOnly = c.busy || !!c.runId
      if (statusOnly && !sid.startsWith('hermes-')) return
      const current = () => {
        const now = get().active()
        return (
          now?.key === c.key &&
          now.sessionId === sid &&
          now.runId === c.runId &&
          now.busy === c.busy &&
          !now.nachlauf &&
          now.fileOffset === c.fileOffset &&
          (statusOnly || now.history === c.history)
        )
      }
      polling.add(c.key)
      try {
        const offset = statusOnly ? -1 : (c.fileOffset ?? -1)
        const j = await apiGet<{
          offset: number
          messages: TranscriptMessage[]
          background?: number
          pending?: boolean
          reportStatus?: Conv['reportStatus']
        }>(`/api/session_tail/${encodeURIComponent(sid)}?offset=${offset}`, {
          signal: AbortSignal.timeout(12000),
          cache: 'no-store',
        })
        if (!current()) return
        if (!Number.isSafeInteger(j.offset) || j.offset < 0 || !Array.isArray(j.messages))
          throw new Error('tail')
        const background = j.background ?? 0
        const awaitingReport = !statusOnly && !!j.pending
        const reportStatus = statusOnly ? null : (j.reportStatus ?? null)
        if (
          !c.syncError &&
          background === c.background &&
          awaitingReport === c.awaitingReport &&
          reportStatus === c.reportStatus &&
          (statusOnly || (j.offset === c.fileOffset && !j.messages.length))
        )
          return
        patch(c.key, {
          background,
          awaitingReport,
          reportStatus,
          syncError: false,
          ...(!statusOnly
            ? {
                fileOffset: j.offset,
                history: verlaufAnhaengen(c.history, j.messages),
              }
            : {}),
        })
      } catch {
        if (current() && !c.syncError) patch(c.key, { syncError: true })
      } finally {
        polling.delete(c.key)
      }
    },

    // Gelöschte Session: war sie offen, eine frische zeigen.
    forgetSession(sessionId) {
      const c = get().active()
      if (c?.sessionId === sessionId) get().newSession()
      set((st) => ({
        convs: Object.fromEntries(
          Object.entries(st.convs).filter(([, chat]) => chat.sessionId !== sessionId),
        ),
      }))
    },
  }
})
