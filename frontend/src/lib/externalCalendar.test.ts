import {
  CONF_KEY,
  ExternFehler,
  PUFFER_KEY,
  entkoppeln,
  holen,
  koppeln,
  leseConf,
  lesePuffer,
  normBasis,
  normVorkommen,
  schreibePuffer,
} from './externalCalendar'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const BASIS = 'http://127.0.0.1:18770'

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

it('Adresse: nur http(s), ohne Schrägstrich am Ende, nie CONSTRUCT selbst', () => {
  expect(normBasis(' http://127.0.0.1:8770/ ', 'http://127.0.0.1:8765')).toBe(
    'http://127.0.0.1:8770',
  )
  expect(normBasis('https://kal.example.org/basis/', 'http://127.0.0.1:8765')).toBe(
    'https://kal.example.org/basis',
  )
  expect(normBasis('127.0.0.1:8770', 'http://127.0.0.1:8765')).toBeNull()
  expect(normBasis('javascript:alert(1)', 'http://127.0.0.1:8765')).toBeNull()
  expect(normBasis('http://user:pw@127.0.0.1:8770', 'http://127.0.0.1:8765')).toBeNull()
  // Die eigene Adresse würde Code und Schlüssel an den CONSTRUCT-Server schicken.
  expect(normBasis('http://127.0.0.1:8765/', 'http://127.0.0.1:8765')).toBeNull()
})

it('Vorkommen: Kaputtes fällt heraus, ganztägig hat keine Zeit', () => {
  expect(
    normVorkommen([
      { schluessel: 'a', datum: '2027-01-05', zeit: '10:00', titel: 'Zahnarzt', ganztaegig: false },
      { schluessel: 'b', datum: '2027-01-06', zeit: '08:00', titel: 'Urlaub', ganztaegig: true },
      { schluessel: 'c', datum: '05.01.2027', zeit: '', titel: 'falsches Datum' },
      { schluessel: 'd', datum: '2027-01-07', zeit: '', titel: '  ' },
      'quatsch',
      { schluessel: 'e', datum: '2027-03-01', zeit: '', titel: 'Geburtstag', jaehrlich: true },
    ]),
  ).toEqual([
    {
      schluessel: 'a',
      datum: '2027-01-05',
      zeit: '10:00',
      titel: 'Zahnarzt',
      ganztaegig: false,
      jaehrlich: false,
    },
    {
      schluessel: 'b',
      datum: '2027-01-06',
      zeit: '',
      titel: 'Urlaub',
      ganztaegig: true,
      jaehrlich: false,
    },
    {
      schluessel: 'e',
      datum: '2027-03-01',
      zeit: '',
      titel: 'Geburtstag',
      ganztaegig: true,
      jaehrlich: true,
    },
  ])
  expect(normVorkommen(null)).toEqual([])
})

it('Koppeln schickt Code und Namen an die Quelle, ohne Cookies', async () => {
  const f = vi
    .spyOn(globalThis, 'fetch')
    .mockResolvedValue(json({ schluessel: 'GEHEIM', quelle: 'Testquelle' }))
  await expect(koppeln(BASIS, '123456')).resolves.toEqual({
    schluessel: 'GEHEIM',
    quelle: 'Testquelle',
  })
  const [url, init] = f.mock.calls[0]!
  expect(url).toBe(`${BASIS}/api/termine/anzeige/koppeln`)
  expect(init?.method).toBe('POST')
  expect(init?.credentials).toBe('omit')
  expect(JSON.parse(String(init?.body))).toEqual({ code: '123456', name: 'CONSTRUCT' })
})

it('Koppeln: Fehlertext der Quelle kommt durch, Netzfehler heißt Status 0', async () => {
  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ error: 'Code abgelaufen' }, 403))
  await expect(koppeln(BASIS, '123456')).rejects.toMatchObject({
    message: 'Code abgelaufen',
    status: 403,
  })
  vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'))
  const e = await koppeln(BASIS, '123456').catch((x: unknown) => x)
  expect(e).toBeInstanceOf(ExternFehler)
  expect((e as ExternFehler).status).toBe(0)
})

it('Lesen: Schlüssel im Kopf, Zeitraum gedeckelt, 401 als Fehler', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
    json({
      quelle: 'Testquelle',
      stand: 'v7',
      vorkommen: [{ schluessel: 'x', datum: '2027-01-05', zeit: '', titel: 'T', ganztaegig: true }],
    }),
  )
  const r = await holen({ basis: BASIS, schluessel: 'GEHEIM' }, '2027-01-01', 999)
  expect(r.quelle).toBe('Testquelle')
  expect(r.vorkommen).toHaveLength(1)
  const [url, init] = f.mock.calls[0]!
  expect(url).toBe(`${BASIS}/api/termine/anzeige?ab=2027-01-01&tage=400`)
  expect((init?.headers as Record<string, string>)['X-Geraet']).toBe('GEHEIM')
  expect(init?.credentials).toBe('omit')

  vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(json({ error: 'unbekannt' }, 401))
  await expect(
    holen({ basis: BASIS, schluessel: 'GEHEIM' }, '2027-01-01', 30),
  ).rejects.toMatchObject({ status: 401 })
})

it('Entkoppeln: Fehler der Quelle werden geschluckt', async () => {
  const f = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
  await expect(entkoppeln({ basis: BASIS, schluessel: 'GEHEIM' })).resolves.toBeUndefined()
  expect(f.mock.calls[0]![0]).toBe(`${BASIS}/api/termine/anzeige/entkoppeln`)
})

it('Puffer gehört zu genau einer Kopplung', () => {
  schreibePuffer({
    kopplung: 'k1',
    ab: '2027-01-01',
    tage: 400,
    abgerufen: 1,
    quelle: 'Q',
    stand: 's',
    vorkommen: [],
  })
  expect(lesePuffer('k1')?.quelle).toBe('Q')
  expect(lesePuffer('k2')).toBeNull()
  expect(lesePuffer('')).toBeNull()
  localStorage.setItem(PUFFER_KEY, '{kaputt')
  expect(lesePuffer('k1')).toBeNull()
})

it('ohne Eintrag: nicht gekoppelt, Standardadresse', () => {
  expect(leseConf()).toMatchObject({ basis: 'http://127.0.0.1:8770', schluessel: '' })
  localStorage.setItem(CONF_KEY, 'kaputt')
  expect(leseConf().schluessel).toBe('')
})
