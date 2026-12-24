import { useChat } from './chat'

describe('Zeitversetzte Antworten', () => {
  const original = useChat.getState()
  it('lädt nach einem Lesefehler erneut und entfernt gelöschte Verläufe aus dem Speicher', async () => {
    const state = useChat.getState
    const session = {
      project: 'hermes',
      id: 'hermes-local-' + 'a'.repeat(64),
      cwd: '/p',
      title: 'Test',
      renamed: false,
      mtime: 0,
      archived: false,
      agent: '',
    }
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(
        Response.json({ messages: [{ role: 'user', text: 'alt' }], offset: 2 }),
      )
    vi.stubGlobal('fetch', fetch)
    await state().openSession(session)
    const key = state().activeKey
    await state().openSession(session)
    expect(state().activeKey).toBe(key)
    expect(state().active()?.history[0]).toMatchObject({ kind: 'user', text: 'alt' })
    state().forgetSession(session.id)
    expect(Object.values(state().convs).some((c) => c.sessionId === session.id)).toBe(false)
  })
  afterEach(() => {
    useChat.setState(original, true)
    vi.unstubAllGlobals()
  })
  it.each(['hermes-local-test', '01234567'])(
    'holt verspätete Antwort ab done-Marke genau einmal: %s',
    async (sid) => {
      const state = useChat.getState
      const count = sid.startsWith('hermes-') ? 2 : 0
      const tail = vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockImplementationOnce(async () =>
          Response.json({ offset: 15, messages: [{ role: 'assistant', text: 'Fertig' }] }),
        )
      vi.stubGlobal('fetch', async (url: string) => {
        if (url === '/api/chat') return Response.json({ run_id: 'r' })
        if (url.startsWith('/api/session_tail/')) return tail(url)
        return new Response(
          `data: {"type":"text","text":"Zwischenstand"}\n\ndata: {"type":"done","session_id":"${sid}","offset":10,"background":${count}}\n\n`,
        )
      })
      state().newSession()
      await state().send('Los')
      expect(state().active()?.fileOffset).toBe(10)
      expect(state().active()?.background).toBe(count)
      await state().pollTail()
      expect(state().active()?.syncError).toBe(true)
      await Promise.all([state().pollTail(), state().pollTail()])
      expect(tail).toHaveBeenCalledTimes(2)
      expect(tail).toHaveBeenLastCalledWith(`/api/session_tail/${sid}?offset=10`)
      expect(state().active()).toMatchObject({ syncError: false, background: 0, fileOffset: 15 })
      expect(JSON.stringify(state().active()?.history).match(/Fertig/g)).toHaveLength(1)
    },
  )
  it('Claude: bleibt nach dem ersten done verbunden und zeigt den zweiten Zug', async () => {
    const state = useChat.getState
    let stream!: ReadableStreamDefaultController<Uint8Array>
    const emit = (ev: object) =>
      stream.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(ev)}\n\n`))
    vi.stubGlobal('fetch', async (url: string) =>
      url === '/api/chat'
        ? Response.json({ run_id: 'r' })
        : new Response(
            new ReadableStream<Uint8Array>({
              start(controller) {
                stream = controller
              },
            }),
          ),
    )
    state().newSession()
    const sent = state().send('Los')
    await vi.waitFor(() => expect(stream).toBeDefined())
    emit({ type: 'text', text: 'Starte' })
    emit({ type: 'background', count: 1 })
    emit({ type: 'nachlauf', tasks: ['Build'] })
    emit({ type: 'done', session_id: '01234567' })
    await vi.waitFor(() =>
      expect(state().active()).toMatchObject({ background: 1, nachlauf: true, runId: 'r' }),
    )
    emit({ type: 'background', count: 0 })
    emit({ type: 'neuer_zug' })
    emit({ type: 'text', text: 'Fertig' })
    emit({ type: 'done', session_id: '01234567', offset: 99 })
    stream.close()
    await sent
    expect(state().active()).toMatchObject({
      background: 0,
      nachlauf: false,
      runId: null,
      fileOffset: 99,
    })
    expect(JSON.stringify(state().active()?.history).match(/Fertig/g)).toHaveLength(1)
  })
  it('holt nach abgelehntem Chatstart ab der letzten bekannten Marke weiter ab', async () => {
    const state = useChat.getState
    state().newSession()
    const c = state().active()!
    useChat.setState({
      convs: { [c.key]: { ...c, sessionId: '01234567', fileOffset: 42 } },
    })
    const tail = vi.fn().mockResolvedValue(Response.json({ offset: 55, messages: [] }))
    vi.stubGlobal('fetch', async (url: string) =>
      url === '/api/chat' ? new Response(null, { status: 401 }) : tail(url),
    )
    await state().send('Los')
    expect(state().active()).toMatchObject({ busy: false, runId: null })
    await state().pollTail()
    expect(tail).toHaveBeenCalledWith('/api/session_tail/01234567?offset=42')
  })
  it('ignoriert verspätete Polls nach einem Wechsel der Sitzung', async () => {
    const state = useChat.getState
    let resolve!: (r: Response) => void
    vi.stubGlobal(
      'fetch',
      async () =>
        new Promise<Response>((done) => {
          resolve = done
        }),
    )
    state().newSession()
    const c = state().active()!
    useChat.setState({
      convs: { [c.key]: { ...c, sessionId: 'hermes-local-test', fileOffset: 5 } },
    })
    const request = state().pollTail()
    state().newSession()
    resolve(Response.json({ offset: 12, messages: [{ role: 'assistant', text: 'Alt' }] }))
    await request
    expect(JSON.stringify(state().active()?.history)).not.toContain('Alt')
  })
  it.each([
    [false, false],
    [true, false],
    [false, true],
  ])(
    'beachtet Modell, Bild und Abbruch nach Modellwechsel (Nachlauf: %s, Stopp: %s)',
    async (nachlauf, stopp) => {
      const state = useChat.getState
      const alt = state().active()!.model
      const neu = 'openai-codex:gpt-6.2-sol'
      const starts: object[] = []
      const inject = vi.fn()
      let stream!: ReadableStreamDefaultController<Uint8Array>
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (url === '/api/chat') {
          starts.push(JSON.parse(String(init.body)))
          return Response.json({ run_id: `r${starts.length}` })
        }
        if (url === '/api/stream/r1')
          return new Response(
            new ReadableStream<Uint8Array>({
              start(c) {
                stream = c
              },
            }),
          )
        if (url.startsWith('/api/inject/')) {
          inject(url)
          return Response.json({})
        }
        return new Response('data: {"type":"done"}\n\n')
      })
      const erster = state().send('eins')
      await vi.waitFor(() => expect(stream).toBeDefined())
      if (nachlauf) {
        stream.enqueue(new TextEncoder().encode('data: {"type":"nachlauf"}\n\n'))
        await vi.waitFor(() => expect(state().active()?.nachlauf).toBe(true))
      }
      state().setModel(neu)
      state().addPending({ path: '/bild', url: '/vorschau', name: 'bild' })
      await state().send('zwei', { jetzt: !nachlauf })
      const wartend = state().active()
      if (stopp) state().stop()
      state().setModel(alt)
      expect(starts).toHaveLength(1)
      stream.enqueue(new TextEncoder().encode('data: {"type":"closed"}\n\n'))
      stream.close()
      await erster
      expect(inject).not.toHaveBeenCalled()
      expect(wartend).toMatchObject({ model: neu, queue: [{ text: 'zwei', urls: ['/vorschau'] }] })
      if (stopp) {
        expect(starts).toHaveLength(1)
        expect(state().active()?.queue).toEqual([])
        return
      }
      expect(starts).toMatchObject([
        { model: alt },
        { message: 'zwei', model: neu, images: ['/bild'] },
      ])
      await vi.waitFor(() =>
        expect(state().active()).toMatchObject({ busy: false, queue: [], model: alt }),
      )
    },
  )
  it.each([409, 500, 0])(
    'behandelt einen späten Einwurffehler (%i) nach Laufende',
    async (status) => {
      let ende!: (res: Response) => void
      let antwort!: (res: Response) => void
      const gesendet: string[] = []
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        if (url === '/api/chat') {
          gesendet.push(JSON.parse(String(init.body)).message)
          return Response.json({ run_id: `r${gesendet.length}` })
        }
        if (url === '/api/stream/r1')
          return new Promise<Response>((resolve) => {
            ende = resolve
          })
        if (url === '/api/inject/r1')
          return new Promise<Response>((resolve) => {
            antwort = resolve
          })
        return new Response('data: {"type":"done"}\n\n')
      })
      const state = useChat.getState
      state().newSession()
      const erster = state().send('eins')
      await vi.waitFor(() => expect(ende).toBeDefined())
      const zweiter = state().send('zwei')
      ende(new Response('data: {"type":"done"}\n\n'))
      await erster
      expect(state().active()?.busy).toBe(false)
      antwort(status ? new Response(null, { status }) : Response.error())
      await zweiter
      expect(state().active()?.queue).toEqual([])
      expect(gesendet).toEqual(status === 409 ? ['eins', 'zwei'] : ['eins'])
      if (status !== 409)
        expect(state().active()?.history.slice(-1)[0]).toMatchObject({
          kind: 'note',
          note: { params: { text: 'zwei' } },
        })
    },
  )
  it.each([true, false])(
    'behält inzwischen gesendete Nachrichten (Laden erfolgreich: %s)',
    async (ok) => {
      let fertig!: (res: Response) => void
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementationOnce(
            () =>
              new Promise<Response>((resolve) => {
                fertig = resolve
              }),
          )
          .mockRejectedValue(new Error('offline')),
      )
      const laden = useChat.getState().openSession({
        project: 'p',
        id: 's',
        cwd: '/p',
        title: '',
        renamed: false,
        mtime: 0,
        archived: false,
        agent: '',
      })
      await useChat.getState().send('neu')
      const neu = useChat.getState().active()!.history.slice(1)
      expect(neu[0]).toMatchObject({ kind: 'user', text: 'neu' })
      fertig(
        ok
          ? Response.json({ messages: [{ role: 'user', text: 'alt' }], offset: 42 })
          : new Response(null, { status: 503 }),
      )
      await laden
      expect(useChat.getState().active()!.history).toEqual(
        ok ? [expect.objectContaining({ kind: 'user', text: 'alt' }), ...neu] : neu,
      )
      expect(useChat.getState().active()!.fileOffset).toBeNull()
    },
  )
})

// Alt+Enter / ⏳: die Nachricht wartet, bis der Lauf vorbei ist, statt in ihn hinein.
it('hinten anstellen geht in die Warteschlange, nicht in den laufenden Lauf', async () => {
  const fetchSpy = vi.fn()
  vi.stubGlobal('fetch', fetchSpy)
  const key = useChat.getState().activeKey!
  useChat.setState((s) => ({
    convs: { ...s.convs, [key]: { ...s.convs[key]!, busy: true, runId: 'r1' } },
  }))
  await useChat.getState().send('erst danach', { hinten: true })
  expect(useChat.getState().convs[key]!.queue).toEqual([
    { text: 'erst danach', images: [], urls: [], model: useChat.getState().active()!.model },
  ])
  expect(fetchSpy).not.toHaveBeenCalled()
  vi.unstubAllGlobals()
})

// Abriss mitten im Lauf: der Server spielt beim Neuverbinden von vorn nach.
// Was schon zu sehen war, bleibt stehen, bis der Rückstand es eingeholt hat,
// auch über einen Versuch hinweg, der gar nicht erst zustande kommt.
describe('Neuverbinden nach einem Abriss', () => {
  const original = useChat.getState()
  const enc = new TextEncoder()
  const sse = (evs: object[]) => evs.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  /** Ein Stream, der `anfang` sofort schickt und dann offen bleibt, bis `zu`. */
  function strom(anfang: object[]) {
    let c!: ReadableStreamDefaultController<Uint8Array>
    const body = new ReadableStream<Uint8Array>({
      start(ctrl) {
        c = ctrl
        if (anfang.length) c.enqueue(enc.encode(sse(anfang)))
      },
    })
    return {
      res: new Response(body, { headers: { 'content-type': 'text/event-stream' } }),
      zu: () => c.close(),
    }
  }
  const teil = [
    { type: 'text', text: 'Ich schaue nach.' },
    { type: 'tool', id: 't1', name: 'Bash', input: { command: 'ls' } },
    { type: 'tool_result', id: 't1', content: 'a\nb' },
    { type: 'tool', id: 't2', name: 'Read', input: { file_path: '/a' } },
  ]
  const rest = [
    { type: 'tool_result', id: 't2', content: 'Inhalt' },
    { type: 'text', text: 'Fertig.' },
    { type: 'done' },
    { type: 'closed' },
  ]
  const lauf = () => {
    const c = useChat.getState().active()!
    const bot = c.run?.items.find((i) => i.kind === 'bot')
    return bot?.kind === 'bot' ? bot.blocks.map((b) => (b.t === 'note' ? 'hinweis' : b.t)) : null
  }

  beforeEach(() => {
    vi.useFakeTimers()
    useChat.setState(original, true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    useChat.setState(original, true)
  })

  it('zeigt den alten Stand weiter und setzt den Lauf am Ende einmal in den Verlauf', async () => {
    const stroeme = [strom(teil), null, strom(teil.slice(0, 2)), strom([...teil, ...rest])]
    const versuche: number[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/chat') return json({ run_id: 'r1', session_id: 's1' })
        if (!url.startsWith('/api/stream/')) return json({})
        versuche.push(Date.now())
        const s = stroeme[versuche.length - 1]
        return s ? s.res : new Response('down', { status: 503 })
      }),
    )
    const start = Date.now()
    void useChat.getState().send('hallo')
    await vi.advanceTimersByTimeAsync(50)
    expect(lauf()).toEqual(['text', 'tool', 'tool'])

    // 1. Abriss: alles bleibt stehen, darunter der Hinweis.
    stroeme[0]!.zu()
    await vi.advanceTimersByTimeAsync(50)
    expect(lauf()).toEqual(['text', 'tool', 'tool', 'hinweis'])

    // 2. Der nächste Versuch nach 1 s scheitert (Server noch weg): weiter alles da.
    await vi.advanceTimersByTimeAsync(1000)
    expect(versuche).toHaveLength(2)
    expect(lauf()).toEqual(['text', 'tool', 'tool', 'hinweis'])

    // 3. Erst nach weiteren 2 s der dritte. Er bringt nur den Anfang des
    //    Rückstands und reißt wieder ab: kein Rückschritt auf den halben Lauf.
    await vi.advanceTimersByTimeAsync(1900)
    expect(versuche).toHaveLength(2)
    await vi.advanceTimersByTimeAsync(150)
    expect(versuche).toHaveLength(3)
    expect(lauf()).toEqual(['text', 'tool', 'tool', 'hinweis'])
    stroeme[2]!.zu()
    await vi.advanceTimersByTimeAsync(50)
    expect(lauf()).toEqual(['text', 'tool', 'tool', 'hinweis'])

    // 4. Der vierte bringt alles: der Lauf steht einmal im Verlauf, ohne Hinweis.
    await vi.advanceTimersByTimeAsync(4000)
    expect(versuche).toHaveLength(4)
    stroeme[3]!.zu()
    await vi.advanceTimersByTimeAsync(50)
    expect(versuche.map((t) => Math.round((t - start) / 100) / 10)).toEqual([0, 1.1, 3.1, 7.2])
    const c = useChat.getState().active()!
    expect(c.run).toBeNull()
    expect(c.busy).toBe(false)
    expect(c.history.map((i) => i.kind)).toEqual(['note', 'user', 'bot'])
    const bot = c.history[2]!
    expect(bot.kind === 'bot' && bot.blocks.map((b) => b.t)).toEqual([
      'text',
      'tool',
      'tool',
      'text',
    ])
    expect(bot.kind === 'bot' && bot.blocks[2]).toMatchObject({ result: { content: 'Inhalt' } })
  })

  it('übernimmt einen kürzeren Lauf, wenn nach dem Rückstand nichts mehr kommt', async () => {
    // Der Server hat den Lauf nach einem Neustart neu aufgebaut: weniger als vorher.
    const stroeme = [strom(teil), strom(teil.slice(0, 1))]
    let n = 0
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url === '/api/chat') return json({ run_id: 'r1', session_id: 's1' })
        if (!url.startsWith('/api/stream/')) return json({})
        return stroeme[n++]?.res ?? new Response('down', { status: 503 })
      }),
    )
    void useChat.getState().send('hallo')
    await vi.advanceTimersByTimeAsync(50)
    stroeme[0]!.zu()
    await vi.advanceTimersByTimeAsync(1100)
    expect(lauf()).toEqual(['text', 'tool', 'tool', 'hinweis'])
    await vi.advanceTimersByTimeAsync(300)
    expect(lauf()).toEqual(['text'])
    useChat.getState().stop()
    await vi.advanceTimersByTimeAsync(50)
  })
})
