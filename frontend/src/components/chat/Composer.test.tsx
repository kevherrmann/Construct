import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act } from 'react'
import { MemoryRouter } from 'react-router'
import { initI18n } from '@/lib/i18n'
import { entwurfLesen } from '@/lib/chat/merken'
import { useChat, type Conv } from '@/stores/chat'
import { Composer } from './Composer'

const original = useChat.getState()
beforeAll(() => initI18n('de'))
beforeEach(() => {
  sessionStorage.clear()
  vi.spyOn(globalThis, 'fetch').mockImplementation(
    async () => new Response('[]', { headers: { 'content-type': 'application/json' } }),
  )
})
afterEach(() => {
  useChat.setState(original, true)
  vi.restoreAllMocks()
})

const zeige = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/chat']}>
        <Composer />
      </MemoryRouter>
    </QueryClientProvider>,
  )
it('zeigt Hintergrundaufgaben und Synchronisationsfehler auch gleichzeitig', () => {
  const key = unterhaltung('hermes-local-test')
  useChat.setState((st) => ({
    convs: { ...st.convs, [key]: { ...st.convs[key]!, background: 2, syncError: true } },
  }))
  zeige()
  expect(screen.getByText('Hintergrundaufgaben: 2')).toBeInTheDocument()
  expect(screen.getByText(/Verlauf nicht aktuell/)).toBeInTheDocument()
})

it('meldet einen fehlenden Abschluss statt unbegrenzt zu warten', async () => {
  unterhaltung('hermes-local-test')
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ offset: 55, messages: [], reportStatus: 'missing' }),
  )
  await useChat.getState().pollTail()
  vi.mocked(fetch).mockImplementation(async () => Response.json({ path: '/', children: [] }))
  zeige()
  expect(screen.getByText(/Keine Abschlussmeldung erhalten/)).toBeInTheDocument()
  expect(screen.queryByText(/Warte auf Abschlussbericht/)).not.toBeInTheDocument()
})

it.each(['bypassPermissions', 'plan', 'default'] as const)(
  'entfernt die Modusauswahl und behält die Rechte bei: %s',
  (mode) => {
    useChat.setState({ mode })
    zeige()
    expect(screen.queryByTitle(/Berechtigungs-Modus/)).not.toBeInTheDocument()
    expect(screen.getByTitle(/Arbeitsordner/)).toBeInTheDocument()
    expect(useChat.getState().mode).toBe(mode)
    if (mode === 'bypassPermissions') expect(screen.queryByText('Auto')).not.toBeInTheDocument()
    else expect(screen.getByText(mode === 'plan' ? /📋 Plan/ : /🛡 Standard/)).toBeInTheDocument()
  },
)

it('öffnet die Auswahl nur mit /mode und schließt sie nach der Wahl', async () => {
  useChat.setState({ mode: 'bypassPermissions' })
  vi.mocked(fetch).mockImplementation(async () => Response.json({ path: '/', children: [] }))
  zeige()
  tippe('/mode')
  fireEvent.keyDown(feld(), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('button', { name: /Plan.*nur lesen/ }))
  expect(useChat.getState().mode).toBe('plan')
  expect(screen.queryByTitle(/Berechtigungs-Modus/)).not.toBeInTheDocument()
})

const feld = () => screen.getByRole<HTMLTextAreaElement>('textbox')
const tippe = (text: string) => fireEvent.change(feld(), { target: { value: text } })

/** Eine zweite Unterhaltung mit Session-ID anlegen und (wahlweise) zeigen. */
function unterhaltung(sessionId: string, aktiv = true): string {
  const vorlage = Object.values(useChat.getState().convs)[0]!
  const c: Conv = { ...vorlage, key: `conv-${sessionId}`, sessionId }
  act(() =>
    useChat.setState((s) => ({
      convs: { ...s.convs, [c.key]: c },
      activeKey: aktiv ? c.key : s.activeKey,
    })),
  )
  return c.key
}

it('behält auch spät hochgeladene Anhänge bei der ursprünglichen Unterhaltung', async () => {
  const key = useChat.getState().activeKey!
  vi.mocked(fetch).mockImplementation(() => new Promise<Response>(() => {}))
  const { container } = zeige()
  let fertig!: (res: Response) => void
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        fertig = resolve
      }),
  )
  fireEvent.change(container.querySelector('input[type=file]')!, {
    target: { files: [new File(['A'], 'A.pdf')] },
  })
  act(() => useChat.getState().newSession())
  await act(async () => fertig(Response.json({ path: 'A.pdf', url: '/uploads/A.pdf' })))
  expect(screen.queryByText(/A\.pdf/)).toBeNull()
  vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'))
  await act(async () => useChat.getState().send('B'))
  const chat = vi.mocked(fetch).mock.calls.find(([url]) => url === '/api/chat')
  expect(JSON.parse(String(chat?.[1]?.body))).toMatchObject({ message: 'B', images: [] })
  act(() => useChat.getState().activate(key))
  expect(screen.getByText(/A\.pdf/)).toBeTruthy()
  act(() => useChat.getState().newSession())
  expect(screen.queryByText(/A\.pdf/)).toBeNull()
})

describe('Entwurf im Eingabefeld', () => {
  it('übersteht das Neuladen (neues Eingabefeld, derselbe Speicher)', () => {
    const erste = zeige()
    tippe('halb fertig')
    expect(entwurfLesen(null)).toBe('halb fertig')
    erste.unmount()
    zeige()
    expect(feld().value).toBe('halb fertig')
  })

  it('gehört zur Session: jede zeigt ihren eigenen', () => {
    const neu = useChat.getState().activeKey!
    zeige()
    tippe('für den neuen Chat')
    unterhaltung('s1')
    expect(feld().value).toBe('')
    tippe('für s1')
    expect(entwurfLesen('s1')).toBe('für s1')
    expect(entwurfLesen(null)).toBe('für den neuen Chat')
    act(() => useChat.getState().activate(neu))
    expect(feld().value).toBe('für den neuen Chat')
  })

  it('zieht mit, wenn der neue Chat seine Session-ID bekommt', () => {
    const key = useChat.getState().activeKey!
    zeige()
    tippe('schon die nächste Frage')
    act(() =>
      useChat.setState((s) => ({
        convs: { ...s.convs, [key]: { ...s.convs[key]!, sessionId: 's9' } },
      })),
    )
    expect(feld().value).toBe('schon die nächste Frage')
    expect(entwurfLesen('s9')).toBe('schon die nächste Frage')
    expect(entwurfLesen(null)).toBe('')
  })

  it('ist nach dem Senden weg', () => {
    vi.spyOn(useChat.getState(), 'send').mockResolvedValue()
    zeige()
    tippe('abschicken')
    fireEvent.keyDown(feld(), { key: 'Enter' })
    expect(feld().value).toBe('')
    expect(entwurfLesen(null)).toBe('')
  })
})
