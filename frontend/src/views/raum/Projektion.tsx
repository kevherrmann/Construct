import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChatView } from '@/views/chat/ChatView'
import { KartenInhalt } from './RaumKarten'
import { aufBuehne } from './kamera'
import { STATIONEN, type Ansicht, type Auftritt } from './stationen'
import s from './Raum.module.css'

const TITEL: Record<Ansicht, string> = {
  protokoll: 'Protokoll',
  uhr: 'Uhr',
  projekte: 'Projekte',
  sessions: 'Sessions',
  kalender: 'Kalender',
  skills: 'Skills',
  mcp: 'MCP',
  werkbank: 'Werkbank',
  mail: 'E-Mails',
  ausruestung: 'Modell & Modus',
  tickets: 'Tickets',
  personal: 'Personal',
  einstellungen: 'Einstellungen',
}

/** Die Seite, auf der der Inhalt erscheint, läuft ins Weiß des Construct aus. */
export function Weiss({ auftritt }: { auftritt: Auftritt }) {
  const w = 'rgba(247, 248, 248, 0.97)'
  const b = auftritt.breite
  const richtung = auftritt.seite === 'rechts' ? 'to left' : 'to right'
  return (
    <div
      className={s.weiss}
      style={{
        background: `linear-gradient(${richtung}, ${w} 0%, ${w} ${b + 3}%, rgba(247, 248, 248, 0) ${b + 17}%)`,
      }}
    />
  )
}

/** Feine Linie vom Inhalt zur Station, wie eine Beschriftung in einer Skizze. */
export function Leitlinie({ auftritt }: { auftritt: Auftritt }) {
  const [sx, sy] = aufBuehne(auftritt, auftritt.ziel)
  const rechts = auftritt.seite === 'rechts'
  const kante = rechts ? 100 - 3 - auftritt.breite : 3 + auftritt.breite
  const knick = rechts ? kante - 2.5 : kante + 2.5
  const y = 13
  return (
    <>
      <svg
        className={`${s.leitlinie} ${rechts ? '' : s.leitlinieRechts}`}
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden
      >
        <polyline
          points={`${kante},${y} ${knick},${y} ${sx},${sy}`}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span className={s.leitpunkt} style={{ left: `${sx}%`, top: `${sy}%` }} aria-hidden />
    </>
  )
}

/** Inhalt einer Station: erscheint neben ihr im Weiß, kein Fenster. */
function Projektion({
  auftritt,
  titel,
  hinweis,
  onClose,
  blatt = false,
  children,
}: {
  auftritt: Auftritt
  titel: string
  hinweis: string
  onClose: () => void
  /** Kompakt: als Karte von unten statt neben der Station. */
  blatt?: boolean
  children: ReactNode
}) {
  const { t } = useTranslation()
  const rechts = auftritt.seite === 'rechts'
  return (
    <section
      className={
        blatt ? s.blatt : `${s.projektion} ${rechts ? s.projektionRechts : s.projektionLinks}`
      }
      style={
        blatt ? undefined : { width: `${auftritt.breite}%`, [rechts ? 'right' : 'left']: '3%' }
      }
    >
      <header className={s.projektionKopf}>
        <div>
          <h2>{titel}</h2>
          {hinweis && <p>{hinweis}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label={t('Schließen')} title="Esc">
          ✕
        </button>
      </header>
      <div className={s.projektionInhalt}>{children}</div>
    </section>
  )
}

export function RaumPanel({
  ansicht,
  auftritt,
  kompakt,
  sessionTitel,
  schliessen,
}: {
  ansicht: Ansicht
  auftritt: Auftritt
  kompakt: boolean
  sessionTitel: string
  schliessen: () => void
}) {
  const { t } = useTranslation()
  return (
    <Projektion
      blatt={kompakt}
      auftritt={auftritt}
      titel={t(TITEL[ansicht])}
      hinweis={
        ansicht === 'protokoll'
          ? t('Chat: {t}', { t: sessionTitel || t('neue Session') })
          : ansicht === 'einstellungen'
            ? t('Was du siehst und womit du redest')
            : t(STATIONEN.find((st) => st.panel === ansicht)?.hint ?? '')
      }
      onClose={schliessen}
    >
      {ansicht === 'protokoll' ? (
        <div className={s.protokollInhalt} data-scroll>
          <ChatView />
        </div>
      ) : (
        <KartenInhalt panel={ansicht} onDone={schliessen} />
      )}
    </Projektion>
  )
}
