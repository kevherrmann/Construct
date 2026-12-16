import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { CONF_KEY, LEER } from '@/lib/externalCalendar'
import { initI18n } from '@/lib/i18n'
import { queryClient } from '@/lib/queryClient'
import { useExternCalendar } from '@/stores/externalCalendar'
import { useSettings } from '@/stores/settings'
import { ExternalCalendarSection } from './ExternalCalendarSection'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const BASIS = 'http://127.0.0.1:18770'
const zeige = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <ExternalCalendarSection />
    </QueryClientProvider>,
  )

beforeAll(() => initI18n('de'))
afterEach(() => {
  vi.restoreAllMocks()
  queryClient.clear()
  localStorage.clear()
  useExternCalendar.setState({ conf: { ...LEER } })
})

it('koppeln und entkoppeln: nur mit der Quelle, nichts in settings.json', async () => {
  const save = vi.spyOn(useSettings.getState(), 'save')
  const f = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    const u = String(url)
    if (u.endsWith('/koppeln')) return json({ schluessel: 'GEHEIM-7', quelle: 'Testquelle' })
    if (u.endsWith('/entkoppeln')) return json({})
    return json({ quelle: 'Testquelle', stand: 'v1', vorkommen: [] })
  })
  zeige()
  // Vorgabe: die Quelle auf demselben Rechner.
  const adresse = screen.getByLabelText('Adresse der Quelle')
  expect(adresse).toHaveValue('http://127.0.0.1:8770')
  fireEvent.change(adresse, { target: { value: `${BASIS}/` } })
  fireEvent.change(screen.getByLabelText('Kopplungscode'), { target: { value: '123456' } })
  fireEvent.click(screen.getByRole('button', { name: 'Koppeln' }))
  expect(await screen.findByText('Gekoppelt mit Testquelle')).toBeVisible()

  const conf = JSON.parse(localStorage.getItem(CONF_KEY)!)
  expect(conf).toMatchObject({ basis: BASIS, schluessel: 'GEHEIM-7', quelle: 'Testquelle' })
  await waitFor(() =>
    expect(f.mock.calls.some(([u]) => String(u).includes('anzeige?ab='))).toBe(true),
  )

  fireEvent.click(screen.getByRole('button', { name: 'Entkoppeln' }))
  expect(await screen.findByRole('button', { name: 'Koppeln' })).toBeVisible()
  expect(JSON.parse(localStorage.getItem(CONF_KEY)!).schluessel).toBe('')

  // Jede Anfrage ging an die Quelle, keine an CONSTRUCT (/api/…).
  expect(f.mock.calls.every(([u]) => String(u).startsWith(BASIS))).toBe(true)
  expect(save).not.toHaveBeenCalled()
})

it('Fehler der Quelle und falsche Eingaben werden angezeigt, ohne zu koppeln', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: 'Code falsch' }, 403))
  zeige()
  fireEvent.change(screen.getByLabelText('Kopplungscode'), { target: { value: '12' } })
  fireEvent.click(screen.getByRole('button', { name: 'Koppeln' }))
  expect(await screen.findByText(/Der Code hat 6 Ziffern/)).toBeInTheDocument()
  expect(f).not.toHaveBeenCalled()

  fireEvent.change(screen.getByLabelText('Kopplungscode'), { target: { value: '654321' } })
  fireEvent.click(screen.getByRole('button', { name: 'Koppeln' }))
  expect(await screen.findByText(/Code falsch/)).toBeInTheDocument()
  expect(localStorage.getItem(CONF_KEY)).toBeNull()
})

it('nach 401 erscheint der Hinweis, neu zu koppeln', () => {
  useExternCalendar.setState({
    conf: { ...LEER, quelle: 'Testquelle', ungueltig: true },
  })
  zeige()
  expect(screen.getByText(/Kopplung mit Testquelle ungültig/)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Koppeln' })).toBeVisible()
})
