import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiGet, apiPost } from '@/lib/api'

const B = '/api/druck'

export interface Drucker {
  id: string
  name: string
  technik: string
  bauraum: number[] | null
  farben: number
}

export interface Material {
  id: string
  name: string
  technik: string
  dichte: number | null
}

export interface DruckStatus {
  forma: boolean
  forma_print: boolean
  version: string
  version_print: string
  ordner: string
  ordner_da: boolean
  drucker: string
  material: string
  profile: { drucker: Drucker[]; materialien: Material[] }
}

export interface ModellInfo {
  name: string
  art: 'forma' | 'stl' | 'obj' | 'glb' | '3mf'
  groesse: number
  geaendert: number
  gebaut: number | null
  druckbar: boolean | null
  fehler: boolean
  veraltet: boolean
}

export interface Problem {
  pruefung: string
  stufe: 'Critical' | 'Warning' | 'Info'
  anzahl: number
  meldungen: string[]
  orte: number[][]
}

export interface Werte {
  size_mm?: number[]
  volume_cm3?: number
  part_mass_g?: number
  purge_mass_g?: number
  total_mass_g?: number
  print_time_min?: number
  swap_time_min?: number
  total_time_min?: number
  ams_swap_count?: number
  unique_materials?: number
  overhang_area_mm2?: number
  min_wall_measured_mm?: number
  bed_contact_area_mm2?: number
  floating_island_count?: number
}

export interface Ergebnis {
  name: string
  zeit: number
  quelle_mtime: number
  drucker: string
  material: string
  fehler: string
  druckbar: boolean | null
  dauer: number
  bau: {
    warnungen: string[]
    befunde: unknown[]
    teile: Record<
      string,
      { groesse: number[]; volumen: number; dicht: boolean; dreiecke: number; komponenten: number }
    >
    text: string
    ms: number
  } | null
  pruefung: {
    drucker: string
    material: string
    checks: Record<string, 'pass' | 'warn' | 'fail'>
    probleme: Problem[]
    werte: Werte
    hinweise?: string[]
    einheit: { source_unit?: string; scale_to_mm?: number; inferred?: boolean; warnings?: string[] }
  } | null
  dateien: { modell: boolean; vorschau: boolean; heatmap: boolean }
}

export const dateiUrl = (name: string, art: 'modell' | 'vorschau' | 'heatmap', stand: number) =>
  `${B}/datei?name=${encodeURIComponent(name)}&art=${art}&v=${stand}`

export const useDruckStatus = () =>
  useQuery({ queryKey: ['druck', 'status'], queryFn: () => apiGet<DruckStatus>(`${B}/status`) })

// Alle paar Sekunden: baut der Assistent im Chat, sieht die Kachel es so.
export const useModelle = () =>
  useQuery({
    queryKey: ['druck', 'modelle'],
    queryFn: () => apiGet<{ modelle: ModellInfo[] }>(`${B}/modelle`).then((r) => r.modelle),
    refetchInterval: 3000,
  })

/** stand: Änderungszeit der Datei; ändert der Assistent sie, wird neu gelesen. */
export const useQuelle = (name: string | null, stand: number | undefined) =>
  useQuery({
    queryKey: ['druck', 'quelle', name, stand],
    queryFn: () =>
      apiGet<{ name: string; text: string; geaendert: number }>(
        `${B}/modell?name=${encodeURIComponent(name!)}`,
      ),
    enabled: !!name && name.endsWith('.forma'),
  })

export const useErgebnis = (name: string | null, stand: number | null | undefined) =>
  useQuery({
    queryKey: ['druck', 'ergebnis', name, stand],
    queryFn: () =>
      apiGet<{ ergebnis: Ergebnis | null }>(`${B}/ergebnis?name=${encodeURIComponent(name!)}`).then(
        (r) => r.ergebnis,
      ),
    enabled: !!name,
  })

export function useDruckAktionen() {
  const qc = useQueryClient()
  const neuLaden = () => void qc.invalidateQueries({ queryKey: ['druck'] })
  return {
    bauen: useMutation({
      mutationFn: (b: { name: string; drucker?: string; material?: string }) =>
        apiPost<Ergebnis>(`${B}/bauen`, b),
      onSettled: neuLaden,
    }),
    speichern: useMutation({
      mutationFn: (b: { name: string; text: string }) =>
        fetch(`${B}/modell`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(b),
        }).then(async (r) => {
          const j = (await r.json()) as { error?: string; geaendert?: number }
          if (!r.ok) throw new Error(j.error ?? String(r.status))
          return j
        }),
      onSettled: neuLaden,
    }),
    neu: useMutation({
      mutationFn: (name: string) => apiPost<{ name: string }>(`${B}/neu`, { name }),
      onSettled: neuLaden,
    }),
    exportieren: useMutation({
      mutationFn: (b: { name: string; art: '3mf' | 'stl'; drucker?: string; material?: string }) =>
        apiPost<{ datei: string; name: string; groesse: number }>(`${B}/export`, b),
      onSettled: neuLaden,
    }),
    slicer: useMutation({
      mutationFn: (name: string) => apiPost<{ slicer: string }>(`${B}/slicer`, { name }),
    }),
  }
}
