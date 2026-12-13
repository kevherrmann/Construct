import { useCallback, useEffect, useRef, useState } from 'react'
import { KOMPAKT, useMedien } from '@/hooks/useMedien'
import { useUi } from '@/stores/ui'
import { GANZ, type Kamera } from './kamera'
import { AUFTRITT, EINTAUCHEN, FIGUR, type Ansicht, type StationId } from './stationen'
import { FIGUR_WERKBANK } from './raumGeometrie'

/** Größe eines Elements in Pixeln (ohne Transform), für den Fernseher. */
function useGroesse(ref: React.RefObject<HTMLElement | null>) {
  const [g, setG] = useState({ w: 0, h: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => {
      if (e) setG({ w: e.contentRect.width, h: e.contentRect.height })
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ref])
  return g
}

export function useRaumKamera(werkbankBesetzt: boolean) {
  const setRaum = useUi((st) => st.setRaum)
  const [ansicht, setAnsicht] = useState<Ansicht | null>(null)
  const schliessen = useCallback(() => setAnsicht(null), [])
  // Überfahrene Station: die Kamera stellt darauf scharf. `form` bleibt beim
  // Verlassen stehen, damit die Unschärfe sauber ausblendet.
  const [fokus, setFokus] = useState<StationId | null>(null)
  const [form, setForm] = useState<StationId | null>(null)
  const fokussieren = (id: StationId, an: boolean) => {
    if (an) {
      setFokus(id)
      setForm(id)
    } else setFokus((f) => (f === id ? null : f))
  }
  // Durch den Monitor: 'rein' = in die Chat-Ansicht, 'raus' = beim Betreten
  // des Raums kommt man aus dem Monitor heraus. Farbe = Hintergrund der
  // Farbwelt, in die bzw. aus der man taucht.
  const [tauchen, setTauchen] = useState<'rein' | 'raus' | null>('raus')
  const [vorhang, setVorhang] = useState(true)
  const [tauchFarbe] = useState(
    () => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#000',
  )
  useEffect(() => {
    // erst ein Bild ganz nah am Monitor zeichnen, dann herausfahren
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => setTauchen(null))
    })
    return () => cancelAnimationFrame(id)
  }, [])
  const eintauchen = useCallback(() => {
    setAnsicht(null)
    setFokus(null)
    setTauchen('rein')
  }, [])
  useEffect(() => {
    if (tauchen !== 'rein') return
    const id = setTimeout(() => setRaum(false), 1050)
    return () => clearTimeout(id)
  }, [tauchen, setRaum])
  const welt = useRef<HTMLDivElement>(null)
  /** Ebenen über dem Raumbild werden mit unscharf, außer an ihrer Station. */
  const weichAusser = (id: StationId) => !!fokus && !ansicht && fokus !== id
  const weltGroesse = useGroesse(welt)

  useEffect(() => {
    if (!ansicht) return
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAnsicht(null)
    }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [ansicht])

  const auftritt = ansicht ? AUFTRITT[ansicht] : null
  // Kompakt (Handy, Tablet hochkant): der Raum ist ein Panorama zum Wischen,
  // die Kamera bleibt beim ganzen Raum, Stationen öffnen als Karte von unten.
  const kompakt = useMedien(KOMPAKT)
  const kamera: Kamera = tauchen ? EINTAUCHEN : kompakt ? GANZ : (auftritt ?? GANZ)
  const flaeche = useRef<HTMLDivElement>(null)
  // Wohin das Panorama schaut: zur offenen Station, sonst zu Cody.
  const blickX = auftritt
    ? auftritt.ziel[0]
    : werkbankBesetzt
      ? FIGUR_WERKBANK.l + FIGUR_WERKBANK.w / 2
      : FIGUR.x
  const ersterBlick = useRef(true)
  useEffect(() => {
    const el = flaeche.current
    const buehne = el?.firstElementChild as HTMLElement | null | undefined
    if (!kompakt || !el || !buehne) return
    const zu = (glatt: boolean) =>
      el.scrollTo({
        left: buehne.offsetLeft + (buehne.offsetWidth * blickX) / 100 - el.clientWidth / 2,
        behavior: glatt ? 'smooth' : 'auto',
      })
    zu(!ersterBlick.current)
    ersterBlick.current = false
    // Drehen des Geräts: neu ausrichten (nur bei anderer Breite — die
    // Adressleiste mobiler Browser ändert ständig nur die Höhe).
    let breite = el.clientWidth
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== breite) zu(false)
      breite = el.clientWidth
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [kompakt, blickX])
  return {
    ansicht,
    setAnsicht,
    schliessen,
    fokus,
    setFokus,
    form,
    fokussieren,
    tauchen,
    vorhang,
    setVorhang,
    tauchFarbe,
    eintauchen,
    welt,
    weichAusser,
    weltGroesse,
    auftritt,
    kompakt,
    kamera,
    flaeche,
  }
}
