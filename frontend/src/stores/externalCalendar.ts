import { create } from 'zustand'
import {
  CONF_KEY,
  LEER,
  leseConf,
  loeschePuffer,
  neueKopplung,
  schreibeConf,
  type ExternConf,
} from '@/lib/externalCalendar'
import { queryClient } from '@/lib/queryClient'

// Kopplung mit einem externen Kalender. Absichtlich NICHT im Settings-Store:
// der speichert nach settings.json auf dem Server, und genau dort sollen
// Adresse und Schlüssel nie landen (siehe lib/externalCalendar.ts).
interface ExternStore {
  conf: ExternConf
  /** Adresse ändern, solange nicht gekoppelt. */
  setzeBasis: (basis: string) => void
  gekoppelt: (basis: string, schluessel: string, quelle: string) => void
  /** Lokal vergessen: Schlüssel, Puffer und alles schon Geladene. */
  entkoppelt: () => void
  /** 401 von der Quelle: Schlüssel weg, Hinweis zum neu Koppeln bleibt. */
  abgelehnt: () => void
}

function weg() {
  loeschePuffer()
  queryClient.removeQueries({ queryKey: ['externalCalendar'] })
}

export const useExternCalendar = create<ExternStore>((set, get) => {
  const neu = (c: ExternConf) => {
    schreibeConf(c)
    set({ conf: c })
  }
  return {
    conf: leseConf(),
    setzeBasis: (basis) => neu({ ...get().conf, basis }),
    gekoppelt: (basis, schluessel, quelle) => {
      weg()
      neu({ basis, schluessel, quelle, kopplung: neueKopplung(), ungueltig: false })
    },
    entkoppelt: () => {
      weg()
      neu({ ...LEER, basis: get().conf.basis })
    },
    abgelehnt: () => {
      weg()
      neu({ ...get().conf, schluessel: '', kopplung: '', ungueltig: true })
    },
  }
})

// Zweiter Tab desselben Browsers koppelt oder entkoppelt: hier nachziehen,
// sonst fragt dieser Tab mit einem widerrufenen Schlüssel weiter.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === CONF_KEY || e.key === null) useExternCalendar.setState({ conf: leseConf() })
  })
}
