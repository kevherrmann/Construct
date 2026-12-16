import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { CONF_KEY, LEER } from '@/lib/externalCalendar'
import { initI18n } from '@/lib/i18n'
import { useExternCalendar } from '@/stores/externalCalendar'
import { dateYMD } from '@/views/calendar/dates'
import { KartenInhalt } from './RaumKarten'

// Die Tetris-Animation braucht Canvas und matchMedia, um die geht es hier nicht.
vi.mock('./TetrisUhr', () => ({ TetrisUhr: () => null }))

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
const BASIS = 'http://127.0.0.1:18770'

beforeAll(() => initI18n('de'))
afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  useExternCalendar.setState({ conf: { ...LEER } })
})

it('Uhr: der nächste Termin darf ein externer sein, mit Quelle markiert', async () => {
  const conf = {
    basis: BASIS,
    schluessel: 'K',
    quelle: 'Testquelle',
    kopplung: 'u1',
    ungueltig: false,
  }
  localStorage.setItem(CONF_KEY, JSON.stringify(conf))
  useExternCalendar.setState({ conf })
  const morgen = new Date()
  morgen.setDate(morgen.getDate() + 1)
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const u = String(url)
    if (u.startsWith(BASIS))
      return json({
        quelle: 'Testquelle',
        stand: '1',
        vorkommen: [
          {
            schluessel: 'a',
            datum: dateYMD(morgen),
            zeit: '07:15',
            titel: 'Erfundener Frühtermin',
            ganztaegig: false,
            jaehrlich: false,
          },
        ],
      })
    if (u.startsWith('/api/events'))
      return json([
        {
          id: 'e',
          date: dateYMD(morgen),
          time: '11:00',
          title: 'Eigener später',
          notes: '',
          repeat: '',
          prompt: '',
          created: '',
        },
      ])
    return json([])
  })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <KartenInhalt panel="uhr" onDone={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await screen.findByText(/Erfundener Frühtermin/)).toBeVisible()
  expect(screen.getByText('Testquelle')).toBeVisible()
  expect(screen.queryByText(/Eigener später/)).toBeNull()
})
