// Externer Kalender (nur Anzeige): Termine einer fremden Quelle, etwa einer
// Assistentin auf demselben Rechner, die NUR dieser Browser holt und zeigt.
// Bewusst am CONSTRUCT-Server vorbei: Adresse, Geräteschlüssel und Termine
// liegen ausschließlich im localStorage dieses Browsers. So sehen andere
// Clients derselben Instanz (zweiter Browser, Handy über Tunnel) nichts davon,
// und nichts landet in settings.json, im Chat oder im Modellkontext.
// Deshalb hier auch kein apiGet/apiPost (die sprechen mit CONSTRUCT) und kein
// console.log mit Antworten oder Schlüsseln.
import { getItem, setItem } from './storage'

export const CONF_KEY = 'construct.externalCalendar.v1'
export const PUFFER_KEY = 'construct.externalCalendar.cache.v1'
export const STANDARD_BASIS = 'http://127.0.0.1:8770'
/** Mehr Tage liefert die Quelle laut Protokoll nicht. */
export const MAX_TAGE = 400
/** Eine hängende Quelle soll nicht ewig „lädt“ zeigen. */
const ZEITLIMIT_MS = 10_000

export interface ExternConf {
  basis: string
  /** Geräteschlüssel aus dem Koppeln; leer = nicht gekoppelt (Funktion aus). */
  schluessel: string
  /** Name der Quelle, wie sie ihn beim Koppeln nennt. */
  quelle: string
  /** Zufällige Kennung je Kopplung: trennt Abfragen und Puffer, ohne den
   *  Schlüssel selbst irgendwo als Kennung zu benutzen. */
  kopplung: string
  /** Die Quelle hat den Schlüssel abgelehnt (401): Hinweis, neu zu koppeln. */
  ungueltig: boolean
}

export const LEER: ExternConf = {
  basis: STANDARD_BASIS,
  schluessel: '',
  quelle: '',
  kopplung: '',
  ungueltig: false,
}

export interface ExternVorkommen {
  schluessel: string
  /** YYYY-MM-DD; jährliche kommen schon je Jahr einzeln. */
  datum: string
  /** HH:MM oder leer = ganztägig. */
  zeit: string
  titel: string
  ganztaegig: boolean
  jaehrlich: boolean
}

export interface ExternAntwort {
  quelle: string
  /** Opak: nur die Quelle weiß, was er bedeutet. */
  stand: string
  vorkommen: ExternVorkommen[]
}

/** Letzter erfolgreicher Abruf, damit beim Öffnen sofort etwas steht und eine
 *  kurz nicht erreichbare Quelle nicht alles leer räumt. */
export interface ExternPuffer extends ExternAntwort {
  kopplung: string
  ab: string
  tage: number
  /** Abrufzeit in ms seit 1970. */
  abgerufen: number
}

/** status 0 = Quelle nicht erreichbar (Netz, CORS, Zeitlimit). */
export class ExternFehler extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ExternFehler'
  }
}

// ---- Ablage im Browser ----------------------------------------------------

function leseJson(key: string): unknown {
  const roh = getItem(key)
  if (!roh) return null
  try {
    return JSON.parse(roh)
  } catch {
    return null
  }
}

const text = (v: unknown) => (typeof v === 'string' ? v : '')

export function leseConf(): ExternConf {
  const j = leseJson(CONF_KEY)
  if (!j || typeof j !== 'object') return { ...LEER }
  const o = j as Record<string, unknown>
  return {
    basis: text(o.basis) || STANDARD_BASIS,
    schluessel: text(o.schluessel),
    quelle: text(o.quelle),
    kopplung: text(o.kopplung),
    ungueltig: o.ungueltig === true,
  }
}

export function schreibeConf(c: ExternConf) {
  setItem(CONF_KEY, JSON.stringify(c))
}

export function lesePuffer(kopplung: string): ExternPuffer | null {
  const j = leseJson(PUFFER_KEY) as Partial<ExternPuffer> | null
  // Ein Puffer aus einer früheren Kopplung gehört nicht mehr zu dieser.
  if (!j || !kopplung || j.kopplung !== kopplung || typeof j.abgerufen !== 'number') return null
  return {
    kopplung,
    ab: text(j.ab),
    tage: typeof j.tage === 'number' ? j.tage : 0,
    abgerufen: j.abgerufen,
    quelle: text(j.quelle),
    stand: text(j.stand),
    vorkommen: normVorkommen(j.vorkommen),
  }
}

export function schreibePuffer(p: ExternPuffer) {
  setItem(PUFFER_KEY, JSON.stringify(p))
}

export function loeschePuffer() {
  setItem(PUFFER_KEY, null)
}

// ---- Prüfen, was von außen kommt -------------------------------------------

/** Adresse der Quelle säubern; null = keine brauchbare http(s)-Adresse.
 *  CONSTRUCTs eigene Adresse wird abgelehnt: sonst ginge der Kopplungscode
 *  und später der Geräteschlüssel genau an den Server, der sie nie sehen soll. */
export function normBasis(eingabe: string, eigene = globalThis.location?.origin): string | null {
  const roh = eingabe.trim()
  if (!/^https?:\/\//i.test(roh)) return null
  let u: URL
  try {
    u = new URL(roh)
  } catch {
    return null
  }
  if (u.username || u.password || u.search || u.hash) return null
  if (eigene && u.origin === eigene) return null
  return u.origin + u.pathname.replace(/\/+$/, '')
}

const DATUM = /^\d{4}-\d{2}-\d{2}$/
const ZEIT = /^\d{2}:\d{2}$/

/** Nur, was sich sicher anzeigen lässt; Kaputtes fällt still heraus. */
export function normVorkommen(liste: unknown): ExternVorkommen[] {
  if (!Array.isArray(liste)) return []
  const out: ExternVorkommen[] = []
  for (const x of liste) {
    if (!x || typeof x !== 'object') continue
    const o = x as Record<string, unknown>
    const datum = text(o.datum)
    const titel = text(o.titel).trim()
    if (!DATUM.test(datum) || !titel) continue
    const ganztaegig = o.ganztaegig === true || !ZEIT.test(text(o.zeit))
    out.push({
      schluessel: text(o.schluessel) || `${datum}-${out.length}`,
      datum,
      zeit: ganztaegig ? '' : text(o.zeit),
      // Begrenzt: ein Kalenderfeld ist kein Ort für Romane.
      titel: titel.slice(0, 200),
      ganztaegig,
      jaehrlich: o.jaehrlich === true,
    })
  }
  return out
}

// ---- Protokoll ---------------------------------------------------------------

async function anfrage(url: string, init: RequestInit, signal?: AbortSignal): Promise<unknown> {
  // AbortSignal.timeout/any fehlen im älteren WebKitGTK des Desktop-Fensters.
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), ZEITLIMIT_MS)
  const weiter = () => ctl.abort()
  signal?.addEventListener('abort', weiter)
  try {
    let res: Response
    try {
      res = await fetch(url, {
        ...init,
        signal: ctl.signal,
        mode: 'cors',
        // Keine Cookies, kein Referrer: die Quelle braucht nur den Geräteschlüssel.
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        cache: 'no-store',
      })
    } catch {
      throw new ExternFehler('', 0)
    }
    let body: unknown = null
    try {
      body = await res.json()
    } catch {
      /* kein JSON: bei Fehlern reicht der Status */
    }
    if (!res.ok) {
      const msg = body && typeof body === 'object' ? text((body as { error?: unknown }).error) : ''
      throw new ExternFehler(msg, res.status)
    }
    return body
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', weiter)
  }
}

export async function koppeln(
  basis: string,
  code: string,
): Promise<{ schluessel: string; quelle: string }> {
  const j = await anfrage(`${basis}/api/termine/anzeige/koppeln`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name: 'CONSTRUCT' }),
  })
  const o = (j ?? {}) as Record<string, unknown>
  const schluessel = text(o.schluessel)
  if (!schluessel) throw new ExternFehler('', 502)
  return { schluessel, quelle: text(o.quelle) }
}

export async function holen(
  conf: Pick<ExternConf, 'basis' | 'schluessel'>,
  ab: string,
  tage: number,
  signal?: AbortSignal,
): Promise<ExternAntwort> {
  const n = Math.max(1, Math.min(MAX_TAGE, Math.round(tage)))
  const j = await anfrage(
    `${conf.basis}/api/termine/anzeige?ab=${encodeURIComponent(ab)}&tage=${n}`,
    { headers: { 'X-Geraet': conf.schluessel } },
    signal,
  )
  const o = (j ?? {}) as Record<string, unknown>
  return { quelle: text(o.quelle), stand: text(o.stand), vorkommen: normVorkommen(o.vorkommen) }
}

/** Abmelden bei der Quelle. Fehler zählen nicht: lokal wird trotzdem gelöscht. */
export async function entkoppeln(conf: Pick<ExternConf, 'basis' | 'schluessel'>) {
  if (!conf.schluessel) return
  try {
    await anfrage(`${conf.basis}/api/termine/anzeige/entkoppeln`, {
      method: 'POST',
      headers: { 'X-Geraet': conf.schluessel },
    })
  } catch {
    /* siehe oben */
  }
}

export const neueKopplung = () =>
  globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36)}`
