// Was eine Ansicht jeder Nachricht an den Server mitgibt, ohne dass es in der
// Sprechblase steht. Die 3D-Druck-Kachel meldet so das offene Modell; der
// Server hängt es als Kontext an (server/druck.py, chat_anhang).
//
// Nur eine Quelle zur Zeit: es ist immer nur eine Ansicht offen.

type Quelle = () => Record<string, unknown> | null

let quelle: Quelle | null = null

/** Quelle setzen; die Rückgabe nimmt sie wieder weg (für useEffect). */
export function setzeBeigabe(q: Quelle): () => void {
  quelle = q
  return () => {
    if (quelle === q) quelle = null
  }
}

export function beigabe(): Record<string, unknown> {
  try {
    return quelle?.() ?? {}
  } catch {
    return {}
  }
}
