import type { ModellInfo } from '@/api/druck'

/** Zustand eines Modells als Punkt: grün druckbar, gelb Probleme, rot Fehler, leer ungebaut. */
export function zustand(m: Pick<ModellInfo, 'gebaut' | 'fehler' | 'druckbar' | 'veraltet'>) {
  if (m.gebaut == null) return 'offen'
  if (m.fehler) return 'fehler'
  if (m.veraltet) return 'alt'
  return m.druckbar ? 'gut' : 'warn'
}
