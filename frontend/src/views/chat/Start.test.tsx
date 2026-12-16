import { fireEvent, render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { CONF_KEY, LEER } from '@/lib/externalCalendar'
import { initI18n } from '@/lib/i18n'
import { useChat } from '@/stores/chat'
import { useExternCalendar } from '@/stores/externalCalendar'
import { dateYMD } from '@/views/calendar/dates'
import { Start } from './Start'

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

const morgen = () => {
  const d = new Date()
  d.setDate(d.getDate() + 1)
  return dateYMD(d)
}

const original = useChat.getState()
beforeAll(() => initI18n('de'))
afterEach(() => {
  useChat.setState(original, true)
  vi.restoreAllMocks()
})

it('zeigt den nächsten Termin, die letzte Session und schickt einen Einstieg', async () => {
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const u = String(url)
    if (u.startsWith('/api/events'))
      return json([
        {
          id: 'e1',
          date: morgen(),
          time: '10:00',
          title: 'Helpdesk-Test',
          notes: '',
          repeat: '',
          prompt: '',
          created: '',
        },
      ])
    if (u.startsWith('/api/sessions'))
      return json([
        {
          id: 'a',
          project: 'p',
          cwd: '/x',
          title: 'Alte Sache',
          renamed: false,
          mtime: 1,
          archived: false,
          agent: '',
        },
        {
          id: 'b',
          project: 'p',
          cwd: '/x',
          title: 'Neueste Sache',
          renamed: false,
          mtime: 9,
          archived: false,
          agent: '',
        },
      ])
    return json([])
  })
  const send = vi.fn().mockResolvedValue(undefined)
  useChat.setState({ send })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <Start />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(await screen.findByText('Helpdesk-Test')).toBeVisible()
  expect(screen.getByText(/morgen · 10:00/)).toBeVisible()
  expect(await screen.findByText('↻ Weiter mit „Neueste Sache“')).toBeVisible()
  fireEvent.click(screen.getByText(/Was kannst du alles\?/))
  expect(send).toHaveBeenCalledWith('Was kannst du alles für mich tun?')
})

describe('externer Kalender (nur Anzeige)', () => {
  const BASIS = 'http://127.0.0.1:18770'
  const KEY = 'GEHEIM-KEY-42'
  afterEach(() => {
    localStorage.clear()
    useExternCalendar.setState({ conf: { ...LEER } })
  })

  it('mischt externe Termine markiert ein und schickt sie nie an CONSTRUCT', async () => {
    const conf = {
      basis: BASIS,
      schluessel: KEY,
      quelle: 'Testquelle',
      kopplung: 'k9',
      ungueltig: false,
    }
    localStorage.setItem(CONF_KEY, JSON.stringify(conf))
    useExternCalendar.setState({ conf })
    const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url)
      if (u.startsWith(BASIS))
        return json({
          quelle: 'Testquelle',
          stand: 'v1',
          vorkommen: [
            {
              schluessel: 'x1',
              datum: morgen(),
              zeit: '09:00',
              titel: 'Erfundene Probe',
              ganztaegig: false,
              jaehrlich: false,
            },
            {
              schluessel: 'x2',
              datum: morgen(),
              zeit: '',
              titel: 'Erfundener Urlaub',
              ganztaegig: true,
              jaehrlich: false,
            },
          ],
        })
      if (u.startsWith('/api/events'))
        return json([
          {
            id: 'e1',
            date: morgen(),
            time: '10:00',
            title: 'Eigener Termin',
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
          <Start />
        </MemoryRouter>
      </QueryClientProvider>,
    )
    expect(await screen.findByText('Erfundene Probe')).toBeVisible()
    const titel = [...document.querySelectorAll('li')].map((li) => li.textContent)
    // Ganztägig zuerst, dann nach Uhrzeit; externe tragen den Namen der Quelle.
    expect(titel).toEqual([
      expect.stringContaining('Erfundener Urlaub'),
      expect.stringContaining('Erfundene Probe'),
      expect.stringContaining('Eigener Termin'),
    ])
    expect(titel[0]).toContain('Testquelle')
    expect(titel[2]).not.toContain('Testquelle')

    // Nur Anfragen an die Quelle tragen den Schlüssel; an CONSTRUCT geht nichts davon.
    const extern = f.mock.calls.filter(([u]) => String(u).startsWith(BASIS))
    expect(extern.length).toBeGreaterThan(0)
    for (const [u, init] of f.mock.calls) {
      if (String(u).startsWith(BASIS)) continue
      const alles = `${String(u)} ${JSON.stringify(init?.headers ?? {})} ${String(init?.body ?? '')}`
      expect(alles).not.toContain(KEY)
      expect(alles).not.toContain('Erfunden')
      expect(String(u)).not.toContain(BASIS)
    }
  })
})
