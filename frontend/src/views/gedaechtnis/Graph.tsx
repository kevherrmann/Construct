import { useEffect, useLayoutEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { Kante, Knoten } from '@/api/gedaechtnis'
import { beschriftung, passt } from './store'
import s from './Gedaechtnis.module.css'

interface Punkt {
  x: number
  y: number
  vx: number
  vy: number
  fest: boolean
}

interface Props {
  knoten: Knoten[]
  kanten: Kante[]
  farben: Map<string, string>
  gewaehlt: string | null
  suche: string
  onWaehle: (id: string) => void
}

const LINK_LAENGE = 80
const ruhig = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
const farbe = (name: string, sonst: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || sonst

// Kräfte-Graph auf einem Canvas, ohne Bibliothek: Knoten stoßen sich ab,
// Verknüpfungen ziehen an, die Mitte hält alles zusammen. Ziehen verschiebt die
// Ansicht oder einen Knoten, das Mausrad zoomt, ein Klick öffnet die Notiz.
export function Graph({ knoten, kanten, farben, gewaehlt, suche, onWaehle }: Props) {
  const { t } = useTranslation()
  const canvas = useRef<HTMLCanvasElement>(null)
  const pos = useRef(new Map<string, Punkt>())
  const sicht = useRef({ x: 0, y: 0, z: 1, angefasst: false })
  const hitze = useRef(1)
  const hover = useRef<string | null>(null)
  const daten = useRef({ knoten, kanten, farben, gewaehlt, suche, onWaehle })
  const wecken = useRef<() => void>(() => {})
  const einpassen = useRef<() => void>(() => {})
  const vorlauf = useRef<() => void>(() => {})
  // Die Zeichenschleife liest die aktuellen Props über die Ref, vor allen anderen Effekten.
  useLayoutEffect(() => {
    daten.current = { knoten, kanten, farben, gewaehlt, suche, onWaehle }
  })

  // Einmal: Zeichenschleife, Größe, Maus.
  useEffect(() => {
    const cv = canvas.current!
    const ctx = cv.getContext('2d')!
    let breite = 0
    let hoehe = 0
    let laeuft = false
    // 0 = noch gar nicht, 1 = grob beim Setzen, 2 = genau, als es zur Ruhe kam
    let eingepasst = 0

    const grade = () => {
      const g = new Map<string, number>()
      for (const k of daten.current.kanten) {
        g.set(k.von, (g.get(k.von) ?? 0) + 1)
        g.set(k.zu, (g.get(k.zu) ?? 0) + 1)
      }
      return g
    }
    const radius = (grad: number) => 3.5 + Math.sqrt(grad) * 1.6

    const schritt = () => {
      const { knoten: ns, kanten: ks } = daten.current
      const a = hitze.current
      const ps = ns.map((k) => pos.current.get(k.id)!).filter(Boolean)
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i]!
        for (let j = i + 1; j < ps.length; j++) {
          const q = ps[j]!
          const dx = p.x - q.x
          const dy = p.y - q.y
          const d2 = dx * dx + dy * dy + 0.01
          if (d2 > 160000) continue
          const f = (1500 / d2) * a
          p.vx += dx * f
          p.vy += dy * f
          q.vx -= dx * f
          q.vy -= dy * f
        }
      }
      for (const k of ks) {
        const p = pos.current.get(k.von)
        const q = pos.current.get(k.zu)
        if (!p || !q) continue
        const dx = q.x - p.x
        const dy = q.y - p.y
        const d = Math.sqrt(dx * dx + dy * dy) || 1
        const f = ((d - LINK_LAENGE) / d) * 0.05 * a
        p.vx += dx * f
        p.vy += dy * f
        q.vx -= dx * f
        q.vy -= dy * f
      }
      for (const p of ps) {
        p.vx -= p.x * 0.006 * a
        p.vy -= p.y * 0.006 * a
        if (p.fest) {
          p.vx = p.vy = 0
          continue
        }
        p.x += p.vx
        p.y += p.vy
        p.vx *= 0.6
        p.vy *= 0.6
      }
      hitze.current = a * 0.985
    }

    const zeichne = () => {
      const { knoten: ns, kanten: ks, farben: fs, gewaehlt: gw, suche: sq } = daten.current
      const v = sicht.current
      const dpr = window.devicePixelRatio || 1
      const text = farbe('--text', '#cfeede')
      const grund = farbe('--bg', '#000600')
      const linie = farbe('--green-dim', '#00a82b')
      const akzent = farbe('--green', '#00ff41')
      const g = grade()
      const fokus = hover.current ?? gw
      const nachbarn = new Set<string>()
      if (fokus) {
        nachbarn.add(fokus)
        for (const k of ks) {
          if (k.von === fokus) nachbarn.add(k.zu)
          if (k.zu === fokus) nachbarn.add(k.von)
        }
      }
      const gesucht = sq.trim() ? new Set(ns.filter((k) => passt(k, sq)).map((k) => k.id)) : null
      const hell = (id: string) =>
        (!fokus || nachbarn.has(id)) && (!gesucht || gesucht.has(id) || id === fokus)

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, breite, hoehe)
      ctx.translate(breite / 2 + v.x, hoehe / 2 + v.y)
      ctx.scale(v.z, v.z)

      ctx.lineWidth = 1 / v.z
      for (const k of ks) {
        const p = pos.current.get(k.von)
        const q = pos.current.get(k.zu)
        if (!p || !q) continue
        const an = fokus && (k.von === fokus || k.zu === fokus)
        ctx.strokeStyle = an ? akzent : linie
        ctx.globalAlpha = an ? 0.9 : hell(k.von) && hell(k.zu) ? 0.28 : 0.06
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(q.x, q.y)
        ctx.stroke()
      }

      for (const k of ns) {
        const p = pos.current.get(k.id)
        if (!p) continue
        const r = radius(g.get(k.id) ?? 0)
        const f = fs.get(k.projekt) ?? akzent
        ctx.globalAlpha = hell(k.id) ? 1 : 0.15
        if (k.id === fokus || k.id === gw) {
          ctx.shadowColor = f
          ctx.shadowBlur = 14
        }
        ctx.fillStyle = f
        ctx.beginPath()
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowBlur = 0
        if (k.id === gw) {
          ctx.strokeStyle = akzent
          ctx.lineWidth = 2 / v.z
          ctx.beginPath()
          ctx.arc(p.x, p.y, r + 4 / v.z, 0, Math.PI * 2)
          ctx.stroke()
          ctx.lineWidth = 1 / v.z
        }
      }

      // Beschriftung in fester Bildschirmgröße: nah dran alle, weit weg nur die
      // Projekte (ihr Inhaltsverzeichnis), sonst die im Fokus oder in der Suche.
      const schrift = farbe('--font', 'sans-serif')
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.lineJoin = 'round'
      for (const k of ns) {
        const p = pos.current.get(k.id)
        if (!p) continue
        const grad = g.get(k.id) ?? 0
        const hub = k.art === 'index' || k.id.startsWith('ich/')
        const zeigen = (fokus ? nachbarn.has(k.id) : v.z >= 1.6 || hub) || gesucht?.has(k.id)
        if (!zeigen || !hell(k.id)) continue
        const y = p.y + radius(grad) + 3 / v.z
        ctx.globalAlpha = 1
        ctx.strokeStyle = grund
        ctx.lineWidth = 3 / v.z
        const name = beschriftung(k)
        ctx.font = `${hub ? 600 : 400} ${(hub ? 12.5 : 11) / v.z}px ${schrift}`
        ctx.strokeText(name, p.x, y)
        ctx.fillStyle = k.id === fokus ? akzent : hub ? (fs.get(k.projekt) ?? text) : text
        ctx.fillText(name, p.x, y)
      }
      ctx.globalAlpha = 1
    }

    const bild = () => {
      laeuft = false
      if (hitze.current > 0.004) {
        schritt()
        laeuft = true
      }
      // Einmal einpassen, sobald sich das Netz gesetzt hat und noch niemand
      // selbst verschoben oder gezoomt hat.
      const stufe = hitze.current <= 0.004 ? 2 : hitze.current < 0.08 ? 1 : 0
      if (stufe > eingepasst && daten.current.knoten.length) {
        eingepasst = stufe
        if (!sicht.current.angefasst) einpassen.current()
      }
      zeichne()
      if (laeuft) requestAnimationFrame(bild)
    }
    wecken.current = () => {
      if (ruhig()) {
        while (hitze.current > 0.004) schritt()
      }
      if (!laeuft) {
        laeuft = true
        requestAnimationFrame(bild)
      }
    }
    // Neue Knoten erst unsichtbar grob setzen, damit das Netz nicht sekundenlang
    // aus der Mitte auseinanderfliegt; den Rest zeigt die Animation.
    vorlauf.current = () => {
      const t0 = performance.now()
      while (hitze.current > 0.07 && performance.now() - t0 < 250) schritt()
    }
    einpassen.current = () => {
      const ps = daten.current.knoten.map((k) => pos.current.get(k.id)).filter(Boolean) as Punkt[]
      if (!ps.length || !breite) return
      const xs = ps.map((p) => p.x)
      const ys = ps.map((p) => p.y)
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
      const z = Math.min(breite / (x1 - x0 + 120), hoehe / (y1 - y0 + 120), 2)
      Object.assign(sicht.current, { z, x: (-(x0 + x1) / 2) * z, y: (-(y0 + y1) / 2) * z })
      wecken.current()
    }

    const groesse = () => {
      const dpr = window.devicePixelRatio || 1
      breite = cv.clientWidth
      hoehe = cv.clientHeight
      cv.width = Math.round(breite * dpr)
      cv.height = Math.round(hoehe * dpr)
      wecken.current()
    }
    const ro = new ResizeObserver(groesse)
    ro.observe(cv)
    groesse()

    const welt = (e: { clientX: number; clientY: number }) => {
      const b = cv.getBoundingClientRect()
      const v = sicht.current
      return {
        x: (e.clientX - b.left - breite / 2 - v.x) / v.z,
        y: (e.clientY - b.top - hoehe / 2 - v.y) / v.z,
      }
    }
    const treffer = (e: { clientX: number; clientY: number }) => {
      const w = welt(e)
      const g = grade()
      let best: string | null = null
      let bestD = Infinity
      for (const k of daten.current.knoten) {
        const p = pos.current.get(k.id)
        if (!p) continue
        const d = Math.hypot(p.x - w.x, p.y - w.y)
        if (d < radius(g.get(k.id) ?? 0) + 5 / sicht.current.z && d < bestD) {
          best = k.id
          bestD = d
        }
      }
      return best
    }

    let zug: {
      id: string | null
      sx: number
      sy: number
      lx: number
      ly: number
      weit: boolean
    } | null = null
    const runter = (e: PointerEvent) => {
      cv.setPointerCapture(e.pointerId)
      const id = treffer(e)
      zug = { id, sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, weit: false }
      if (id) pos.current.get(id)!.fest = true
    }
    const bewegt = (e: PointerEvent) => {
      if (!zug) {
        const id = treffer(e)
        if (id !== hover.current) {
          hover.current = id
          cv.style.cursor = id ? 'pointer' : 'grab'
          wecken.current()
        }
        return
      }
      if (Math.hypot(e.clientX - zug.sx, e.clientY - zug.sy) > 4) zug.weit = true
      if (!zug.weit) return
      sicht.current.angefasst = true
      if (zug.id) {
        const p = pos.current.get(zug.id)!
        Object.assign(p, welt(e))
        hitze.current = Math.max(hitze.current, 0.3)
      } else {
        sicht.current.x += e.clientX - zug.lx
        sicht.current.y += e.clientY - zug.ly
        cv.style.cursor = 'grabbing'
      }
      zug.lx = e.clientX
      zug.ly = e.clientY
      wecken.current()
    }
    const hoch = () => {
      if (!zug) return
      if (zug.id) {
        pos.current.get(zug.id)!.fest = false
        if (!zug.weit) daten.current.onWaehle(zug.id)
      }
      cv.style.cursor = hover.current ? 'pointer' : 'grab'
      zug = null
    }
    const verlassen = () => {
      if (hover.current && !zug) {
        hover.current = null
        wecken.current()
      }
    }
    const rad = (e: WheelEvent) => {
      e.preventDefault()
      const v = sicht.current
      const w = welt(e)
      const z = Math.min(4, Math.max(0.15, v.z * Math.exp(-e.deltaY * 0.0015)))
      const b = cv.getBoundingClientRect()
      v.x = e.clientX - b.left - breite / 2 - w.x * z
      v.y = e.clientY - b.top - hoehe / 2 - w.y * z
      v.z = z
      v.angefasst = true
      wecken.current()
    }
    cv.addEventListener('pointerdown', runter)
    cv.addEventListener('pointermove', bewegt)
    cv.addEventListener('pointerup', hoch)
    cv.addEventListener('pointercancel', hoch)
    cv.addEventListener('pointerleave', verlassen)
    cv.addEventListener('wheel', rad, { passive: false })
    return () => {
      ro.disconnect()
      cv.removeEventListener('pointerdown', runter)
      cv.removeEventListener('pointermove', bewegt)
      cv.removeEventListener('pointerup', hoch)
      cv.removeEventListener('pointercancel', hoch)
      cv.removeEventListener('pointerleave', verlassen)
      cv.removeEventListener('wheel', rad)
    }
  }, [])

  // Neue oder wieder eingeblendete Knoten: neben einen Nachbarn setzen, sonst
  // auf einen Kreis je Projekt. Bekannte behalten ihren Platz.
  useEffect(() => {
    const projekte = [...new Set(knoten.map((k) => k.projekt))]
    let neu = 0
    for (const k of knoten) {
      if (pos.current.has(k.id)) continue
      neu++
      const nachbar = kanten
        .map((x) => (x.von === k.id ? x.zu : x.zu === k.id ? x.von : null))
        .map((id) => (id ? pos.current.get(id) : undefined))
        .find(Boolean)
      const w = (projekte.indexOf(k.projekt) / Math.max(projekte.length, 1)) * Math.PI * 2
      const r = 260
      const bx = nachbar ? nachbar.x : Math.cos(w) * r
      const by = nachbar ? nachbar.y : Math.sin(w) * r
      pos.current.set(k.id, {
        x: bx + (Math.random() - 0.5) * 60,
        y: by + (Math.random() - 0.5) * 60,
        vx: 0,
        vy: 0,
        fest: false,
      })
    }
    hitze.current = Math.max(hitze.current, neu ? 1 : 0.3)
    if (neu) vorlauf.current()
    wecken.current()
  }, [knoten, kanten])

  // Auswahl aus der Liste: liegt die Notiz außerhalb des Bildes, dorthin schwenken.
  useEffect(() => {
    const p = gewaehlt ? pos.current.get(gewaehlt) : undefined
    const cv = canvas.current
    if (p && cv) {
      const v = sicht.current
      const sx = p.x * v.z + v.x
      const sy = p.y * v.z + v.y
      if (Math.abs(sx) > cv.clientWidth / 2 - 40 || Math.abs(sy) > cv.clientHeight / 2 - 40) {
        v.x = -p.x * v.z
        v.y = -p.y * v.z
        v.angefasst = true
      }
    }
    wecken.current()
  }, [gewaehlt])

  // Suche, Farben: nur neu zeichnen.
  useEffect(() => {
    wecken.current()
  }, [suche, farben])

  const zoom = (f: number) => {
    const v = sicht.current
    const z = Math.min(4, Math.max(0.15, v.z * f))
    v.x *= z / v.z
    v.y *= z / v.z
    v.z = z
    v.angefasst = true
    wecken.current()
  }

  return (
    <>
      <canvas
        ref={canvas}
        className={s.canvas}
        role="img"
        aria-label={t('Netz der gemerkten Notizen')}
      />
      <div className={s.zoom}>
        <button type="button" onClick={() => zoom(1.25)} aria-label={t('Hineinzoomen')}>
          +
        </button>
        <button type="button" onClick={() => zoom(0.8)} aria-label={t('Herauszoomen')}>
          −
        </button>
        <button
          type="button"
          onClick={() => einpassen.current()}
          aria-label={t('Alles zeigen')}
          title={t('Alles zeigen')}
        >
          ⌖
        </button>
      </div>
    </>
  )
}
