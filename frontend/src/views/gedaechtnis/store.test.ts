import { describe, expect, it } from 'vitest'
import { verweiseLesbar } from './store'

describe('verweiseLesbar', () => {
  it('zeigt Verweise ohne Klammern', () => {
    expect(verweiseLesbar('upload to [[vps-access]], then [[menu-format|the menu]]')).toBe(
      'upload to **vps-access**, then **the menu**',
    )
    expect(verweiseLesbar('see [[deploy-steps#Caddy]]')).toBe('see **deploy-steps**')
    expect(verweiseLesbar('no links [here]')).toBe('no links [here]')
  })
})
