import { useTranslation } from 'react-i18next'
import { Suspense, lazy, type ComponentType } from 'react'
import type { Settings } from '@/lib/bootstrap'
import { ChatView } from './chat/ChatView'
import { SessionsSide } from './chat/SessionsSide'

// Raum und Menü teilen sich die Lazy-Komponenten. Ein fehlgeschlagener
// Import betrifft nur die jeweilige Spalte, nicht die ganze Anwendung.
function lazyView<P extends object>(load: () => Promise<ComponentType<P>>) {
  const View: ComponentType<P> = lazy(() =>
    load()
      .then((component) => ({ default: component }))
      .catch((error: unknown) => ({
        default: function Ladefehler() {
          const { t } = useTranslation()
          return (
            <p role="alert">
              {t('Fehler')}: {String(error)}
            </p>
          )
        },
      })),
  )
  return function Ansicht(props: P) {
    const { t } = useTranslation()
    return (
      <Suspense fallback={<p role="status">{t('wird geladen…')}</p>}>
        <View {...props} />
      </Suspense>
    )
  }
}

// Alles außer dem Chat wird erst beim Öffnen geladen — der Start bleibt klein.
export const CalendarMain = lazyView(
  async () => (await import('./calendar/CalendarMain')).CalendarMain,
)
export const CalendarSide = lazyView(
  async () => (await import('./calendar/CalendarSide')).CalendarSide,
)
const McpMain = lazyView(async () => (await import('./mcp/McpMain')).McpMain)
export const McpSide = lazyView(async () => (await import('./mcp/McpSide')).McpSide)
export const SkillsMain = lazyView(async () => (await import('./skills/SkillsMain')).SkillsMain)
export const SkillsSide = lazyView(async () => (await import('./skills/SkillsSide')).SkillsSide)
export const MailMain = lazyView(async () => (await import('./mail/MailMain')).MailMain)
export const MailSide = lazyView(async () => (await import('./mail/MailSide')).MailSide)
export const TicketsMain = lazyView<{ onDone?: () => void }>(
  async () => (await import('./tickets/TicketsMain')).TicketsMain,
)
export const TicketsSide = lazyView(async () => (await import('./tickets/TicketsSide')).TicketsSide)
const DokumenteMain = lazyView(
  async () => (await import('./dokumente/DokumenteMain')).DokumenteMain,
)
const DokumenteSide = lazyView(
  async () => (await import('./dokumente/DokumenteSide')).DokumenteSide,
)
const GedaechtnisMain = lazyView(
  async () => (await import('./gedaechtnis/GedaechtnisMain')).GedaechtnisMain,
)
const GedaechtnisSide = lazyView(
  async () => (await import('./gedaechtnis/GedaechtnisSide')).GedaechtnisSide,
)
export const PersonalMain = lazyView(
  async () => (await import('./personal/PersonalMain')).PersonalMain,
)
export const PersonalSide = lazyView(
  async () => (await import('./personal/PersonalSide')).PersonalSide,
)
export const SettingsMain = lazyView(
  async () => (await import('./settings/SettingsMain')).SettingsMain,
)
export const SettingsSide = lazyView(
  async () => (await import('./settings/SettingsSide')).SettingsSide,
)

export type ViewKey =
  | 'chat'
  | 'tickets'
  | 'personal'
  | 'skills'
  | 'calendar'
  | 'mail'
  | 'dokumente'
  | 'gedaechtnis'
  | 'mcp'
  | 'settings'

export interface ViewDef {
  key: ViewKey
  icon: string
  /** Deutscher Quelltext, übersetzt über i18n. */
  label: string
  /** Abschaltbar unter ⚙ → Kacheln; fehlt = immer da. */
  tile?: keyof Settings['tiles']
  /** Nur mit Team-Modus (⚙ → Team). */
  team?: boolean
  /** Inhalt der Seitenleiste unter dem Menü. */
  Side: ComponentType
  /** Hauptbereich rechts. */
  Main: ComponentType
}

// Reihenfolge = Reihenfolge im Menü.
export const VIEWS: ViewDef[] = [
  { key: 'chat', icon: '💬', label: 'Chats', Side: SessionsSide, Main: ChatView },
  {
    key: 'tickets',
    icon: '🎫',
    label: 'Tickets',
    tile: 'tickets',
    Side: TicketsSide,
    Main: TicketsMain,
  },
  {
    key: 'personal',
    icon: '👥',
    label: 'Personal',
    team: true,
    Side: PersonalSide,
    Main: PersonalMain,
  },
  {
    key: 'skills',
    icon: '⚡',
    label: 'Skills',
    tile: 'skills',
    Side: SkillsSide,
    Main: SkillsMain,
  },
  {
    key: 'calendar',
    icon: '📅',
    label: 'Kalender',
    tile: 'kalender',
    Side: CalendarSide,
    Main: CalendarMain,
  },
  { key: 'mail', icon: '📧', label: 'E-Mails', tile: 'mail', Side: MailSide, Main: MailMain },
  {
    key: 'dokumente',
    icon: '🗂',
    label: 'Dokumente',
    tile: 'dokumente',
    Side: DokumenteSide,
    Main: DokumenteMain,
  },
  {
    key: 'gedaechtnis',
    icon: '🧠',
    label: 'Gedächtnis',
    tile: 'gedaechtnis',
    Side: GedaechtnisSide,
    Main: GedaechtnisMain,
  },
  { key: 'mcp', icon: '🔌', label: 'MCP', tile: 'mcp', Side: McpSide, Main: McpMain },
  { key: 'settings', icon: '⚙', label: 'Einstellungen', Side: SettingsSide, Main: SettingsMain },
]

export const visibleViews = (tiles: Settings['tiles'], teamAn = false) =>
  VIEWS.filter((v) => (!v.tile || tiles[v.tile] !== false) && (!v.team || teamAn))
