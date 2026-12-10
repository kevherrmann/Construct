import { lazy, type ComponentType } from 'react'
import type { Settings } from '@/lib/bootstrap'
import { ChatView } from './chat/ChatView'
import { SessionsSide } from './chat/SessionsSide'

// Alles außer dem Chat wird erst beim Öffnen geladen — der Start bleibt klein.
const CalendarMain = lazy(() =>
  import('./calendar/CalendarMain').then((m) => ({ default: m.CalendarMain })),
)
const CalendarSide = lazy(() =>
  import('./calendar/CalendarSide').then((m) => ({ default: m.CalendarSide })),
)
const McpMain = lazy(() => import('./mcp/McpMain').then((m) => ({ default: m.McpMain })))
const McpSide = lazy(() => import('./mcp/McpSide').then((m) => ({ default: m.McpSide })))
const SkillsMain = lazy(() =>
  import('./skills/SkillsMain').then((m) => ({ default: m.SkillsMain })),
)
const SkillsSide = lazy(() =>
  import('./skills/SkillsSide').then((m) => ({ default: m.SkillsSide })),
)
const MailMain = lazy(() => import('./mail/MailMain').then((m) => ({ default: m.MailMain })))
const MailSide = lazy(() => import('./mail/MailSide').then((m) => ({ default: m.MailSide })))
const TicketsMain = lazy(() =>
  import('./tickets/TicketsMain').then((m) => ({ default: m.TicketsMain })),
)
const TicketsSide = lazy(() =>
  import('./tickets/TicketsSide').then((m) => ({ default: m.TicketsSide })),
)
const DokumenteMain = lazy(() =>
  import('./dokumente/DokumenteMain').then((m) => ({ default: m.DokumenteMain })),
)
const DokumenteSide = lazy(() =>
  import('./dokumente/DokumenteSide').then((m) => ({ default: m.DokumenteSide })),
)
const GedaechtnisMain = lazy(() =>
  import('./gedaechtnis/GedaechtnisMain').then((m) => ({ default: m.GedaechtnisMain })),
)
const GedaechtnisSide = lazy(() =>
  import('./gedaechtnis/GedaechtnisSide').then((m) => ({ default: m.GedaechtnisSide })),
)
const PersonalMain = lazy(() =>
  import('./personal/PersonalMain').then((m) => ({ default: m.PersonalMain })),
)
const PersonalSide = lazy(() =>
  import('./personal/PersonalSide').then((m) => ({ default: m.PersonalSide })),
)
const SettingsMain = lazy(() =>
  import('./settings/SettingsMain').then((m) => ({ default: m.SettingsMain })),
)
const SettingsSide = lazy(() =>
  import('./settings/SettingsSide').then((m) => ({ default: m.SettingsSide })),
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
