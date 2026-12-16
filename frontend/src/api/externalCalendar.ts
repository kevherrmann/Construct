import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { CalEvent, KalEintrag } from '@/api/calendar'
import {
  ExternFehler,
  MAX_TAGE,
  holen,
  lesePuffer,
  schreibePuffer,
  type ExternConf,
  type ExternPuffer,
  type ExternVorkommen,
} from '@/lib/externalCalendar'
import { useExternCalendar } from '@/stores/externalCalendar'
import { useSettings } from '@/stores/settings'
import { dateYMD, parseYMD, todayYMD } from '@/views/calendar/dates'

// Termine eines gekoppelten externen Kalenders, direkt von der Quelle geholt
// (nie über den CONSTRUCT-Server, siehe lib/externalCalendar.ts).

/** aus = nicht gekoppelt oder Kalender-Kachel aus; veraltet = Quelle gerade
 *  nicht erreichbar, gezeigt wird der letzte Stand; ungueltig = Quelle hat die
 *  Kopplung abgelehnt. */
export type ExternZustand = 'aus' | 'laedt' | 'ok' | 'veraltet' | 'ungueltig'

export interface ExternTermine {
  zustand: ExternZustand
  quelle: string
  termine: KalEintrag[]
  /** Zeit des gezeigten Stands (ms) oder null. */
  abgerufen: number | null
}

const FUENF_MIN = 5 * 60_000
/** Das Standardfenster beginnt etwas vor heute, damit der Monat im Kalender
 *  (samt Wochen aus dem Vormonat) ohne eigene Abfrage abgedeckt ist. */
const VORLAUF_TAGE = 45

const plusTage = (ds: string, n: number) => {
  const d = parseYMD(ds)
  return dateYMD(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n))
}
const tageZwischen = (von: string, bis: string) =>
  Math.round((Date.parse(`${bis}T12:00:00`) - Date.parse(`${von}T12:00:00`)) / 86_400_000)

export interface Fenster {
  ab: string
  tage: number
  standard: boolean
}

/** Welcher Zeitraum geholt wird. Ohne Bereich (Start, Uhr) und für jeden
 *  Bereich, der ins Standardfenster passt, dieselbe eine Abfrage; nur wer im
 *  Kalender weit zurück oder voraus blättert, löst eine eigene aus. */
export function fensterFuer(heute: string, bereich?: [string, string]): Fenster {
  const ab = plusTage(heute, -VORLAUF_TAGE)
  const bis = plusTage(ab, MAX_TAGE - 1)
  if (!bereich || (bereich[0] >= ab && bereich[1] <= bis))
    return { ab, tage: MAX_TAGE, standard: true }
  const tage = Math.min(MAX_TAGE, tageZwischen(bereich[0], bereich[1]) + 1)
  return { ab: bereich[0], tage, standard: false }
}

/** Externe Vorkommen in der Form der eigenen Termine, markiert mit `extern`. */
export const alsEintraege = (vs: ExternVorkommen[], quelle: string): KalEintrag[] =>
  vs.map((v) => ({
    id: `ext:${v.schluessel}:${v.datum}`,
    date: v.datum,
    time: v.ganztaegig ? '' : v.zeit,
    title: v.titel,
    notes: '',
    // Nie 'yearly': die Quelle hat jedes Jahr schon als eigenes Vorkommen geschickt.
    repeat: '',
    prompt: '',
    created: '',
    extern: { quelle, jaehrlich: v.jaehrlich },
  }))

/** Eigene zuerst: bei gleicher Zeit steht der eigene Termin vorn (stabile Sortierung). */
export const zusammen = (eigene: CalEvent[] | undefined, externe: KalEintrag[]): KalEintrag[] =>
  externe.length ? [...(eigene ?? []), ...externe] : (eigene ?? [])

type Daten = ExternPuffer

async function abrufen(conf: ExternConf, f: Fenster, signal: AbortSignal): Promise<Daten> {
  try {
    const r = await holen(conf, f.ab, f.tage, signal)
    const d: Daten = {
      ...r,
      kopplung: conf.kopplung,
      ab: f.ab,
      tage: f.tage,
      abgerufen: Date.now(),
    }
    if (f.standard) schreibePuffer(d)
    return d
  } catch (e) {
    // 401: die Quelle kennt diesen Browser nicht mehr. Schlüssel und Puffer weg,
    // der Hinweis zum neu Koppeln bleibt stehen.
    if (e instanceof ExternFehler && e.status === 401) useExternCalendar.getState().abgelehnt()
    throw e
  }
}

export function useExternalEvents(bereich?: [string, string]): ExternTermine {
  // Kachel aus heißt: kein Kalender, also auch nichts Externes holen.
  const kachel = useSettings((st) => st.settings.tiles.kalender !== false)
  const conf = useExternCalendar((st) => st.conf)
  const aktiv = kachel && !!conf.schluessel && !conf.ungueltig
  const f = fensterFuer(todayYMD(), bereich)

  const q = useQuery<Daten, Error>({
    // Kopplungskennung statt Schlüssel: der Schlüssel gehört in keine Kennung.
    queryKey: ['externalCalendar', conf.kopplung, f.ab, f.tage],
    enabled: aktiv,
    queryFn: ({ signal }) => abrufen(conf, f, signal),
    // Beim Öffnen sofort den letzten Stand zeigen und trotzdem gleich frisch
    // holen: der Puffer zählt als veraltet (Zeitpunkt 0), sonst stünde nach dem
    // Neuladen bis zu 5 Minuten ein alter Stand ohne Hinweis da. Die echte
    // Abrufzeit trägt der Puffer selbst (abgerufen).
    initialData: f.standard && aktiv ? () => lesePuffer(conf.kopplung) ?? undefined : undefined,
    initialDataUpdatedAt: 0,
    staleTime: FUENF_MIN,
    refetchInterval: FUENF_MIN,
    refetchOnWindowFocus: true,
    // Abgelehnt bleibt abgelehnt; sonst ein zweiter Versuch wie überall.
    retry: (n, e) => !(e instanceof ExternFehler && e.status === 401) && n < 1,
  })

  // Quelle nicht erreichbar und noch nichts im Speicher (anderes Fenster als der
  // Puffer): wenigstens zeigen, was der Puffer für diesen Zeitraum weiß.
  const fehler = aktiv && q.isError
  const ohneDaten = fehler && !q.data
  const notfall = useMemo(
    () => (ohneDaten ? lesePuffer(conf.kopplung) : null),
    [ohneDaten, conf.kopplung],
  )
  const daten = aktiv ? (q.data ?? notfall ?? undefined) : undefined
  const bis = plusTage(f.ab, f.tage - 1)
  const termine = useMemo(() => {
    if (!daten) return []
    const vs =
      daten === notfall
        ? daten.vorkommen.filter((v) => v.datum >= f.ab && v.datum <= bis)
        : daten.vorkommen
    return alsEintraege(vs, daten.quelle || conf.quelle)
  }, [daten, notfall, f.ab, bis, conf.quelle])

  const zustand: ExternZustand = !kachel
    ? 'aus'
    : conf.ungueltig
      ? 'ungueltig'
      : !conf.schluessel
        ? 'aus'
        : fehler
          ? 'veraltet'
          : q.isPending
            ? 'laedt'
            : 'ok'
  return {
    zustand,
    quelle: daten?.quelle || conf.quelle,
    termine: zustand === 'aus' || zustand === 'ungueltig' ? [] : termine,
    abgerufen: daten?.abgerufen ?? null,
  }
}
