import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { useChat } from '@/stores/chat'
import { SessionsSide } from './SessionsSide'

const rows = ['a', 'b'].map((id) => ({ id, title: id, project: 'hermes', cwd: '/p', mtime: 1 }))
vi.mock('@/api/chat', () => ({ useSessions: () => ({ data: { sessions: rows, running: {} } }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
const original = useChat.getState()
const forget = vi.fn()
beforeEach(() => {
  vi.stubGlobal('confirm', () => true)
  vi.stubGlobal('prompt', () => 'Neu')
  useChat.setState({ forgetSession: forget })
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <SessionsSide />
      </QueryClientProvider>
    </MemoryRouter>,
  )
})
afterEach(() => {
  cleanup()
  useChat.setState(original, true)
  vi.unstubAllGlobals()
  forget.mockClear()
})
it.each(['löschen', 'archivieren', 'umbenennen'])('zeigt Fehler bei %s', async (title) => {
  vi.stubGlobal('fetch', async () => Response.json({ error: 'gesperrt' }, { status: 409 }))
  fireEvent.click(screen.getAllByTitle(title)[0]!)
  expect(await screen.findByRole('alert')).toHaveTextContent('gesperrt')
  expect(forget).not.toHaveBeenCalled()
})
it('schließt nur bestätigt gelöschte Chats', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ deleted: true, id: 'a' }))
      .mockRejectedValueOnce(new Error('offline')),
  )
  for (const box of screen.getAllByTitle('auswählen')) fireEvent.click(box)
  fireEvent.click(screen.getByText('🗑 löschen'))
  await waitFor(() => expect(forget).toHaveBeenCalledWith('a'))
  expect(await screen.findByRole('alert')).toHaveTextContent('offline')
  expect(forget).toHaveBeenCalledTimes(1)
  expect(screen.getAllByTitle('auswählen')[1]).toHaveAttribute('aria-checked', 'true')
})
it('verwirft eine Bestätigung für die falsche Sitzung', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ deleted: true, id: 'b' }))
  fireEvent.click(screen.getAllByTitle('löschen')[0]!)
  expect(await screen.findByRole('alert')).toHaveTextContent('fehlgeschlagen')
  expect(forget).not.toHaveBeenCalled()
})
