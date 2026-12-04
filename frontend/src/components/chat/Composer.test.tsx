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
