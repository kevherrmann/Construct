import { describe, expect, it } from 'vitest'
import { eigeneFigur } from './figur'

const bilder = ['idle.webp', 'denken.webp', 'lesen.webp', 'erklaeren.webp', 'werkbank.webp']

describe('eigeneFigur', () => {
  it.each(bilder)('bleibt ohne %s bei der Standardfigur', (fehlt) => {
    expect(eigeneFigur(bilder.filter((bild) => bild !== fehlt))).toBeNull()
  })

  it('zeigt ohne optionale Posen und unvollständige Clips nur Standbilder', () => {
    const figur = eigeneFigur([...bilder, 'video/idle.webm', 'video/idle.mp4'])
    expect(figur?.posen.idle).toBe('/static/figur/idle.webp')
    expect(figur?.posen.sitzen).toBeUndefined()
    expect(figur?.reden).toBeUndefined()
    expect(figur?.videos).toEqual({})
  })

  it('ordnet vollständige Clips der Werkbank zu', () => {
    const figur = eigeneFigur([
      ...bilder,
      'video/arbeiten.webm',
      'video/arbeiten.mp4',
      'video/arbeiten-maske.webp',
    ])
    expect(figur?.videos.arbeiten).toEqual({
      webm: '/static/figur/video/arbeiten.webm',
      mp4: '/static/figur/video/arbeiten.mp4',
      maske: '/static/figur/video/arbeiten-maske.webp',
    })
  })
})
