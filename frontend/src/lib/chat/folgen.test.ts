import {
  folgenAnfang,
  NAH,
  nachHoch,
  nachScroll,
  nachSprung,
  type Folgen,
  type Lage,
} from './folgen'

/** Ansicht 600 px hoch, Inhalt `hoehe`: Lage bei dieser Scrollposition. */
const lage = (top: number, hoehe = 5000): Lage => ({ top, rest: hoehe - top - 600 })
const unten = (hoehe = 5000): Folgen => ({ folgt: true, top: hoehe - 600 })

describe('folgen', () => {
  it('folgt am Anfang', () => {
    expect(folgenAnfang().folgt).toBe(true)
  })

  it('hört sofort auf, wenn der Nutzer nach oben will, auch nah am Ende', () => {
    const z = nachHoch(unten(), lage(4400))
    expect(z.folgt).toBe(false)
    // Die ersten Pixel der Bewegung liegen noch nah am Ende: kein Zurückschnappen.
    const z2 = nachScroll(z, lage(4380))
    expect(z2.folgt).toBe(false)
    expect(lage(4380).rest).toBeLessThan(NAH)
    // Auch nicht, wenn danach Inhalt dazukommt (kein scroll-Ereignis, Abstand wächst).
    expect(nachScroll(z2, lage(4380, 5400)).folgt).toBe(false)
  })

  it('bleibt beim Folgen, wenn es nach oben nichts zu scrollen gibt', () => {
    const z = folgenAnfang()
    expect(nachHoch(z, { top: 0, rest: 0 })).toBe(z)
  })

  it('folgt wieder, wenn der Nutzer zum Ende zurückscrollt', () => {
    let z: Folgen = { folgt: false, top: 3000 }
    z = nachScroll(z, lage(4000))
    expect(z.folgt).toBe(false)
    z = nachScroll(z, lage(4350))
    expect(z.folgt).toBe(true)
  })

  it('hängt die eigene weiche Fahrt zum Ende nicht ab', () => {
    // Neuer Inhalt: das Ende ist 2000 px weg, die Ansicht fährt in Schritten hin.
    let z: Folgen = { folgt: true, top: 2400 }
    for (const top of [2600, 3200, 3900, 4400]) z = nachScroll(z, lage(top))
    expect(z.folgt).toBe(true)
  })

  it('hört auf, wenn die Ansicht weit vom Ende nach oben wandert', () => {
    expect(nachScroll(unten(), lage(3000)).folgt).toBe(false)
  })

  it('am Scrollbalken gezogen reicht schon ein kleines Stück', () => {
    expect(nachScroll(unten(), lage(4390), true).folgt).toBe(false)
    // Ohne die Hand am Balken ist dasselbe Stück nur Zittern gegen die weiche Fahrt.
    expect(nachScroll(unten(), lage(4390)).folgt).toBe(true)
    // Wird beim Ziehen der Inhalt kürzer, steht man weiter am Ende.
    expect(nachScroll(unten(5000), lage(4360, 4960), true).folgt).toBe(true)
  })

  it('bleibt beim Folgen, wenn der Inhalt kürzer wird', () => {
    // Die Denk-Zeile verschwindet: 40 px weniger, die Position rutscht mit hoch.
    const z = nachScroll(unten(5000), lage(4360, 4960))
    expect(z.folgt).toBe(true)
    expect(z.top).toBe(4360)
  })

  it('springt auf Wunsch wieder ans Ende', () => {
    const z: Folgen = { folgt: false, top: 100 }
    expect(nachSprung(z)).toEqual({ folgt: true, top: 100 })
    const f = unten()
    expect(nachSprung(f)).toBe(f)
  })

  it('gibt denselben Zustand zurück, wenn sich nichts ändert', () => {
    const z = unten()
    expect(nachScroll(z, lage(4400))).toBe(z)
  })
})
