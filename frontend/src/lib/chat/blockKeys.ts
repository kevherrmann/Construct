import type { Block } from './types'

/**
 * React-Schlüssel für die Blöcke einer Antwort. Früher der Index: der
 * Denk-Marker wird aber VORNE eingefügt (reducer.ts, thinking_marker), damit
 * verschob sich jeder Index, und alle Werkzeugkarten wurden neu aufgebaut
 * (eine aufgeklappte klappte zu). Jetzt: Werkzeuge über ihre id, alles andere
 * über Art und wievielter dieser Art. Blöcke kommen sonst nur hinten dazu,
 * die Zählung je Art bleibt also stehen.
 */
export function blockKeys(blocks: Block[]): string[] {
  const zahl = new Map<string, number>()
  const vergeben = new Set<string>()
  return blocks.map((b) => {
    const n = zahl.get(b.t) ?? 0
    zahl.set(b.t, n + 1)
    let key = b.t === 'tool' && b.id ? `tool:${b.id}` : `${b.t}:${n}`
    // Dieselbe id zweimal darf es nicht geben; falls doch, kein doppelter Schlüssel.
    if (vergeben.has(key)) key = `${key}:${n}`
    vergeben.add(key)
    return key
  })
}
