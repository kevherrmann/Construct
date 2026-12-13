import { act, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { initI18n } from '@/lib/i18n'
import { useChat } from '@/stores/chat'
import { Hud } from './Hud'

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

const win = (percent: number) => ({ percent, resets_at: '2026-12-13T20:58:54+00:00' })

beforeAll(() => {
  initI18n('de')
})
afterEach(() => {
  vi.restoreAllMocks()
})

it('zeigt in einer Sitzung mit dem ChatGPT-Abo dessen Kontingent statt Claudes', async () => {
  vi.spyOn(window, 'fetch').mockImplementation(async (u) => {
    const url = String(u)
    if (url === '/api/auth/status') return json({ ok: true, cli: true })
    if (url === '/api/usage')
      return json({ available: true, five_hour: win(40), seven_day: win(70), limit_hit: 0 })
    if (url === '/api/llm/codex/usage')
      return json({ available: true, five_hour: win(1), seven_day: win(0), limit_hit: 0 })
    return json({})
  })
  act(() => {
    useChat.getState().newSession()
    useChat.getState().setModel('openai-codex:gpt-6.2-sol')
  })
  const client = new QueryClient()
  render(
    <QueryClientProvider client={client}>
      <Hud />
    </QueryClientProvider>,
  )
  expect(await screen.findByText('99% übrig')).toBeInTheDocument()
  expect(screen.getByText('100% übrig')).toBeInTheDocument()
  expect(screen.getByTitle(/ChatGPT-Abo.*1% verbraucht/)).toBeInTheDocument()
  expect(screen.queryByText('40%')).toBeNull()
  // finishRun aktualisiert alle Kontingente mit dem gemeinsamen Präfix.
  const requests = () =>
    vi.mocked(window.fetch).mock.calls.filter(([url]) => String(url) === '/api/llm/codex/usage')
      .length
  const before = requests()
  await act(() => client.invalidateQueries({ queryKey: ['usage'] }))
  expect(requests()).toBeGreaterThan(before)

  act(() => useChat.getState().setModel('claude-opus-5-5'))
  expect(await screen.findByText('40%')).toBeInTheDocument()
  expect(screen.getByText('5h')).toBeInTheDocument()
  act(() => useChat.getState().setModel('openai:gpt-5'))
  expect(screen.queryByText('40%')).toBeNull()
  expect(screen.queryByText('99% übrig')).toBeNull()
})
