// Was der Server beim Ausliefern der Seite mitgibt (app.py → index()).
// Spiegelt config.DEFAULT_SETTINGS — Felder hier ergänzen, wenn dort welche dazukommen.

export type Lang = 'de' | 'en'
export type ThemeName =
  'matrix' | 'bernstein' | 'eis' | 'space' | 'asche' | 'blut' | 'papier' | 'nebel'

export interface Settings {
  theme: ThemeName
  /** Schrift (lib/fonts.ts); "" = automatisch. */
  font: string
  lang: Lang
  names: { user: string; assistant: string }
  avatars: { user: string; assistant: string }
  hermes: { home: string }
  tiles: {
    skills: boolean
    kalender: boolean
    mail: boolean
    mcp: boolean
    tickets: boolean
    dokumente: boolean
    gedaechtnis: boolean
  }
  background: { mode: 'matrix' | 'plain' | 'image'; image: string; dim: number }
  updates: { auto: boolean; interval_h: number; construct: boolean }
  tts: {
    auto: boolean
    /** "lokal" = Chatterbox auf diesem Rechner (server/tts_lokal.py), sonst Gemini. */
    engine: 'gemini' | 'lokal'
    model: string
    voice: Record<Lang, string>
    style: Record<Lang, string>
    /** Stimmprobe der lokalen Stimme (/uploads/…); leer = deren eingebaute Stimme. */
    probe: Record<Lang, string>
  }
  images: { model: string }
  /** Automatische Modellwahl — vorerst nur Schattenbetrieb, ohne Schalter in der Oberfläche. */
  auto: { schatten: boolean }
  /** Tickets: ordnet der Assistent die Nachrichten selbst zu (Werkzeuge im Prompt)? */
  /** Team-Modus: Firma aus KI-Mitarbeitern. */
  team: { aktiv: boolean }
  /** Klänge im Construct-Raum (lib/klang.ts); lautstaerke 0–100. */
  sound: { effekte: boolean; musik: boolean; lautstaerke: number }
}

export interface Bootstrap {
  user: string
  assistant: string
  claude: boolean
  web_login: boolean
  lang: Lang
  workspace: string
  settings: Settings
  /** Dateien einer eigenen Figur im Raum (static/figur); leer = Cody. */
  figur: string[]
}

declare global {
  interface Window {
    CONSTRUCT?: Partial<Bootstrap>
  }
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'matrix',
  font: '',
  lang: 'en',
  names: { user: '', assistant: 'Cody' },
  avatars: { user: '', assistant: '' },
  hermes: { home: '' },
  tiles: {
    skills: false,
    kalender: true,
    mail: false,
    mcp: false,
    tickets: false,
    dokumente: false,
    gedaechtnis: true,
  },
  background: { mode: 'matrix', image: '', dim: 60 },
  updates: { auto: true, interval_h: 6, construct: true },
  tts: {
    auto: false,
    engine: 'gemini',
    model: 'gemini-3.8-flash-lite-tts',
    voice: { de: 'de-de-podcaster-3', en: 'en-us-podcaster-6' },
    style: { de: '', en: '' },
    probe: { de: '', en: '' },
  },
  images: { model: 'openai/gpt-image-2' },
  auto: { schatten: false },
  team: { aktiv: false },
  sound: { effekte: true, musik: true, lautstaerke: 40 },
}

/** Liest window.CONSTRUCT und füllt Lücken mit Vorgaben (z. B. im Vite-Dev-Server). */
export function readBootstrap(src: Partial<Bootstrap> | undefined = window.CONSTRUCT): Bootstrap {
  const s = src ?? {}
  const settings: Settings = { ...DEFAULT_SETTINGS, ...(s.settings ?? {}) }
  const lang: Lang = s.lang === 'de' || settings.lang === 'de' ? 'de' : 'en'
  return {
    user: s.user ?? settings.names.user,
    assistant: s.assistant || settings.names.assistant || 'Cody',
    claude: s.claude ?? false,
    web_login: s.web_login ?? false,
    lang,
    workspace: s.workspace ?? '',
    settings: { ...settings, lang },
    figur: s.figur ?? [],
  }
}
