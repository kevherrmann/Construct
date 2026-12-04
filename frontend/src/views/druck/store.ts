import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type Reiter = 'ansicht' | 'code' | 'stellen'

// Was die 3D-Druck-Ansicht zeigt. Das offene Modell überlebt das Neuladen:
// wer mitten im Bauen die Seite neu lädt, will dasselbe Teil wiedersehen.
interface DruckState {
  offen: string | null
  reiter: Reiter
  /** Für diese Sitzung gewählt; leer = Vorgabe aus den Einstellungen. */
  drucker: string
  material: string
  draht: boolean
  oeffne: (name: string | null) => void
  setReiter: (r: Reiter) => void
  setDrucker: (id: string) => void
  setMaterial: (id: string) => void
  setDraht: (an: boolean) => void
}

export const useDruckAnsicht = create<DruckState>()(
  persist(
    (set) => ({
      offen: null,
      reiter: 'ansicht',
      drucker: '',
      material: '',
      draht: false,
      oeffne: (offen) => set({ offen }),
      setReiter: (reiter) => set({ reiter }),
      setDrucker: (drucker) => set({ drucker }),
      setMaterial: (material) => set({ material }),
      setDraht: (draht) => set({ draht }),
    }),
    { name: 'construct-druck' },
  ),
)
