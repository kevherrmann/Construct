import { useQuery } from '@tanstack/react-query'
import { apiGet } from '@/lib/api'

export interface Knoten {
  /** "<ordner>/<datei>.md" bzw. "ich/SOUL.md": Schlüssel für /api/gedaechtnis/notiz. */
  id: string
  titel: string
  beschreibung: string
  /** user | feedback | project | reference | index (MEMORY.md) | "" */
  art: string
  projekt: string
  /** Unix-Sekunden */
  geaendert: number
}

export interface Kante {
  von: string
  zu: string
}

export interface Gedaechtnis {
  knoten: Knoten[]
  kanten: Kante[]
}

export interface Notiz {
  id: string
  projekt: string
  kopf: Record<string, string>
  text: string
  pfad: string
}

export const useGedaechtnis = () =>
  useQuery({
    queryKey: ['gedaechtnis'],
    queryFn: () => apiGet<Gedaechtnis>('/api/gedaechtnis'),
    // Der Assistent merkt sich nebenbei etwas: beim Öffnen frisch einlesen.
    refetchOnMount: 'always',
  })

export const useNotiz = (id: string | null) =>
  useQuery({
    queryKey: ['gedaechtnis', 'notiz', id],
    queryFn: () => apiGet<Notiz>(`/api/gedaechtnis/notiz?id=${encodeURIComponent(id!)}`),
    enabled: !!id,
    refetchOnMount: 'always',
  })
