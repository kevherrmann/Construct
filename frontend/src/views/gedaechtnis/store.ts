import { create } from 'zustand'
import type { Knoten } from '@/api/gedaechtnis'

// Was Seitenleiste und Graph teilen: ausgeblendete Projekte, aufgeklappte
// Ordner und die Suche. Überlebt den Wechsel in andere Ansichten.
interface GedaechtnisUi {
  aus: Record<string, boolean>
  offen: Record<string, boolean>
  suche: string
  umschalten: (projekt: string) => void
  aufklappen: (projekt: string) => void
  setSuche: (s: string) => void
}

export const useGedaechtnisUi = create<GedaechtnisUi>((set) => ({
  aus: {},
  offen: {},
  suche: '',
  umschalten: (p) => set((s) => ({ aus: { ...s.aus, [p]: !s.aus[p] } })),
  aufklappen: (p) => set((s) => ({ offen: { ...s.offen, [p]: !s.offen[p] } })),
  setSuche: (suche) => set({ suche }),
}))

// Feste Farben je Projekt: hell genug für dunkle Themen, satt genug für helle.
// "Ich" (SOUL/USER) bekommt immer die Akzentfarbe des Themas.
const FARBEN = [
  '#3fb6ff',
  '#ff7a45',
  '#c77dff',
  '#ffd23f',
  '#ff4d8d',
  '#2ee6c5',
  '#8fa8ff',
  '#ff9f1c',
  '#9be15d',
  '#f15bb5',
  '#00bbf9',
  '#e07a5f',
]

/** Projekte in fester Reihenfolge (meiste Notizen zuerst) mit Farbe. */
export function projekte(knoten: Knoten[], akzent: string) {
  const zahl = new Map<string, number>()
  for (const k of knoten) zahl.set(k.projekt, (zahl.get(k.projekt) ?? 0) + 1)
  const ich = knoten.find((k) => k.id.startsWith('ich/'))?.projekt
  const liste = [...zahl.entries()].sort(
    (a, b) =>
      Number(b[0] === ich) - Number(a[0] === ich) || b[1] - a[1] || a[0].localeCompare(b[0]),
  )
  let i = 0
  return liste.map(([name, n]) => ({
    name,
    n,
    farbe: name === ich ? akzent : FARBEN[i++ % FARBEN.length]!,
  }))
}

export const akzentFarbe = () =>
  getComputedStyle(document.documentElement).getPropertyValue('--green').trim() || '#00ff41'

export const passt = (k: Knoten, suche: string) => {
  const q = suche.trim().toLowerCase()
  return !q || `${k.titel} ${k.beschreibung} ${k.projekt}`.toLowerCase().includes(q)
}

/** Das Inhaltsverzeichnis eines Projekts heißt im Netz wie das Projekt. */
export const beschriftung = (k: Knoten) => (k.art === 'index' ? k.projekt : k.titel)

// [[name]], [[name|Text]] und [[name#Abschnitt]] wie in Obsidian als hervorgehobenes
// Wort zeigen statt mit Klammern; anklicken lassen sich die Verweise unten als Chips.
export const verweiseLesbar = (text: string) =>
  text.replace(
    /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g,
    (_, ziel: string, alias?: string) => `**${(alias ?? ziel).trim()}**`,
  )
