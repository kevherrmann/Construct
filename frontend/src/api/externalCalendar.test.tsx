import type { ReactNode } from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClientProvider } from '@tanstack/react-query'
import { CONF_KEY, LEER, PUFFER_KEY, schreibePuffer, type ExternConf } from '@/lib/externalCalendar'
import { queryClient } from '@/lib/queryClient'
import { useExternCalendar } from '@/stores/externalCalendar'
import { useSettings } from '@/stores/settings'
import { todayYMD, upcoming } from '@/views/calendar/dates'
import type { CalEvent } from './calendar'
import { alsEintraege, fensterFuer, useExternalEvents, zusammen } from './externalCalendar'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const BASIS = 'http://127.0.0.1:18770'
const GEKOPPELT: ExternConf = {
  basis: BASIS,
  schluessel: 'GEHEIM-123',
  quelle: 'Testquelle',
  kopplung: 'k1',
  ungueltig: false,
}
const ANTWORT = {
  quelle: 'Testquelle',
  stand: 'v1',
  vorkommen: [
    {
      schluessel: 'a1',
      datum: '2099-01-05',
      zeit: '10:00',
      titel: 'Erfunden A',
      ganztaegig: false,
      jaehrlich: false,
    },
    {
      schluessel: 'g1',
      datum: '2099-03-01',
      zeit: '',
      titel: 'Geburtstag X',
      ganztaegig: true,
      jaehrlich: true,
    },
  ],
}

const original = useSettings.getState().settings
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
)
const koppeln = (c: ExternConf) => {
  localStorage.setItem(CONF_KEY, JSON.stringify(c))
  useExternCalendar.setState({ conf: c })
}

afterEach(() => {
  vi.restoreAllMocks()
  queryClient.clear()
  localStorage.clear()
  useExternCalendar.setState({ conf: { ...LEER } })
  useSettings.setState({ settings: original })
})

it('ohne Kopplung: kein Abruf, Zustand aus', async () => {
  const f = vi.spyOn(globalThis, 'fetch')
  const { result } = renderHook(() => useExternalEvents(), { wrapper })
  await new Promise((r) => setTimeout(r, 20))
  expect(f).not.toHaveBeenCalled()
  expect(result.current).toMatchObject({ zustand: 'aus', termine: [] })
})

it('Kalender-Kachel aus: auch gekoppelt kein Abruf und nichts zu sehen', async () => {
  koppeln(GEKOPPELT)
  schreibePuffer({
    ...ANTWORT,
    kopplung: 'k1',
    ab: todayYMD(),
    tage: 400,
    abgerufen: 1,
    vorkommen: [],
  })
  useSettings.setState({ settings: { ...original, tiles: { ...original.tiles, kalender: false } } })
  const f = vi.spyOn(globalThis, 'fetch')
  const { result } = renderHook(() => useExternalEvents(), { wrapper })
  await new Promise((r) => setTimeout(r, 20))
  expect(f).not.toHaveBeenCalled()
  expect(result.current).toMatchObject({ zustand: 'aus', termine: [] })
})

it('gekoppelt: holt direkt von der Quelle, markiert und puffert', async () => {
  koppeln(GEKOPPELT)
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json(ANTWORT))
  const { result } = renderHook(() => useExternalEvents(), { wrapper })
  await waitFor(() => expect(result.current.zustand).toBe('ok'))
  const [url, init] = f.mock.calls[0]!
  const w = fensterFuer(todayYMD())
  expect(url).toBe(`${BASIS}/api/termine/anzeige?ab=${w.ab}&tage=400`)
  expect((init?.headers as Record<string, string>)['X-Geraet']).toBe('GEHEIM-123')
  expect(result.current.quelle).toBe('Testquelle')
  expect(result.current.termine).toEqual([
    expect.objectContaining({
      date: '2099-01-05',
      time: '10:00',
      title: 'Erfunden A',
      repeat: '',
      extern: { quelle: 'Testquelle', jaehrlich: false },
    }),
    expect.objectContaining({
      date: '2099-03-01',
      time: '',
      repeat: '',
      extern: { quelle: 'Testquelle', jaehrlich: true },
    }),
  ])
  const puffer = JSON.parse(localStorage.getItem(PUFFER_KEY)!)
  expect(puffer).toMatchObject({ kopplung: 'k1', quelle: 'Testquelle' })
  expect(puffer.vorkommen).toHaveLength(2)
  expect(typeof puffer.abgerufen).toBe('number')
})

it('Quelle nicht erreichbar: letzter Stand bleibt, Zustand veraltet mit Abrufzeit', async () => {
  koppeln(GEKOPPELT)
  const damals = Date.now() - 3 * 3_600_000
  schreibePuffer({
    ...ANTWORT,
    vorkommen: [ANTWORT.vorkommen[0]!],
    kopplung: 'k1',
    ab: fensterFuer(todayYMD()).ab,
    tage: 400,
    abgerufen: damals,
  })
  const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
  const { result } = renderHook(() => useExternalEvents(), { wrapper })
  // Sofort aus dem Puffer, bevor die Quelle überhaupt antwortet.
  expect(result.current.termine.map((e) => e.title)).toEqual(['Erfunden A'])
  await waitFor(() => expect(result.current.zustand).toBe('veraltet'), { timeout: 4000 })
  expect(f).toHaveBeenCalled()
  expect(result.current.abgerufen).toBe(damals)
  expect(result.current.termine.map((e) => e.title)).toEqual(['Erfunden A'])
})

it('401: Kopplung ungültig, Schlüssel und Puffer gelöscht, nichts mehr zu sehen', async () => {
  koppeln(GEKOPPELT)
  schreibePuffer({
    ...ANTWORT,
    kopplung: 'k1',
    ab: fensterFuer(todayYMD()).ab,
    tage: 400,
    abgerufen: 1,
  })
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ error: 'widerrufen' }, 401))
  const { result } = renderHook(() => useExternalEvents(), { wrapper })
  await waitFor(() => expect(result.current.zustand).toBe('ungueltig'))
  expect(result.current.termine).toEqual([])
  expect(localStorage.getItem(PUFFER_KEY)).toBeNull()
  const conf = JSON.parse(localStorage.getItem(CONF_KEY)!)
  expect(conf).toMatchObject({ schluessel: '', ungueltig: true })
  // Kein zweiter Versuch mit dem abgelehnten Schlüssel.
  await new Promise((r) => setTimeout(r, 50))
  expect(f).toHaveBeenCalledTimes(1)
})

it('Kalender weit voraus: eigene Abfrage nur für den sichtbaren Ausschnitt', async () => {
  koppeln(GEKOPPELT)
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(json({ ...ANTWORT, vorkommen: [] }))
  const { result } = renderHook(() => useExternalEvents(['2199-01-01', '2199-02-11']), { wrapper })
  await waitFor(() => expect(result.current.zustand).toBe('ok'))
  expect(f.mock.calls[0]![0]).toBe(`${BASIS}/api/termine/anzeige?ab=2199-01-01&tage=42`)
  // Nur das Standardfenster wird gepuffert.
  expect(localStorage.getItem(PUFFER_KEY)).toBeNull()
})

it('Fenster: Monat um heute passt ins Standardfenster', () => {
  const w = fensterFuer('2027-01-15')
  expect(w).toEqual({ ab: '2026-12-01', tage: 400, standard: true })
  expect(fensterFuer('2027-01-15', ['2026-12-29', '2027-02-08']).standard).toBe(true)
  expect(fensterFuer('2027-01-15', ['2026-10-27', '2026-12-07'])).toEqual({
    ab: '2026-10-27',
    tage: 42,
    standard: false,
  })
})

it('Zusammenführen: nach Datum und Zeit sortiert, ganztägige zuerst, eigene vor externen', () => {
  const eigen = (id: string, date: string, time: string, repeat: '' | 'yearly' = ''): CalEvent => ({
    id,
    date,
    time,
    title: id,
    notes: '',
    repeat,
    prompt: '',
    created: '',
  })
  const ext = alsEintraege(
    [
      {
        schluessel: 'x1',
        datum: '2027-01-05',
        zeit: '09:00',
        titel: 'ext 9',
        ganztaegig: false,
        jaehrlich: false,
      },
      {
        schluessel: 'x2',
        datum: '2027-01-05',
        zeit: '',
        titel: 'ext ganz',
        ganztaegig: true,
        jaehrlich: false,
      },
      {
        schluessel: 'x3',
        datum: '2027-01-05',
        zeit: '10:00',
        titel: 'ext 10',
        ganztaegig: false,
        jaehrlich: false,
      },
      {
        schluessel: 'x4',
        datum: '2027-01-03',
        zeit: '12:00',
        titel: 'ext vorbei',
        ganztaegig: false,
        jaehrlich: false,
      },
      // Jährlich, aber schon als einzelnes Vorkommen: darf nicht ins nächste Jahr rollen.
      {
        schluessel: 'x5',
        datum: '2026-03-01',
        zeit: '',
        titel: 'ext jährlich alt',
        ganztaegig: true,
        jaehrlich: true,
      },
    ],
    'Q',
  )
  const alle = zusammen(
    [eigen('eigen 10', '2027-01-05', '10:00'), eigen('eigen geb', '2020-01-06', '', 'yearly')],
    ext,
  )
  expect(upcoming(alle, '2027-01-04').map((x) => x.e.title)).toEqual([
    'ext ganz',
    'ext 9',
    'eigen 10',
    'ext 10',
    'eigen geb',
  ])
  expect(zusammen(undefined, [])).toEqual([])
})
