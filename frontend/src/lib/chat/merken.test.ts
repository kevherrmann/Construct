import { entwurfLesen, entwurfMerken, offenLesen, offenMerken } from './merken'

beforeEach(() => sessionStorage.clear())

describe('Entwurf', () => {
  it('gilt je Session; der neue Chat hat seinen eigenen', () => {
    entwurfMerken('s1', 'halb fertig')
    entwurfMerken(null, 'neue Idee')
    expect(entwurfLesen('s1')).toBe('halb fertig')
    expect(entwurfLesen('s2')).toBe('')
    expect(entwurfLesen(null)).toBe('neue Idee')
  })

  it('räumt leere Entwürfe weg', () => {
    entwurfMerken('s1', 'x')
    entwurfMerken('s1', '')
    expect(entwurfLesen('s1')).toBe('')
    expect(sessionStorage.length).toBe(0)
  })

  it('geht ohne Speicher leer aus, statt zu werfen', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('voll')
    })
    expect(() => entwurfMerken('s1', 'x')).not.toThrow()
    expect(entwurfLesen('s1')).toBe('')
    spy.mockRestore()
  })
})

describe('offene Session', () => {
  it('merkt sich ID und Ordner, und dass keine offen ist', () => {
    expect(offenLesen()).toBeNull()
    offenMerken({ id: 's1', cwd: '/home/x/projekt' })
    expect(offenLesen()).toEqual({ id: 's1', cwd: '/home/x/projekt' })
    offenMerken(null)
    expect(offenLesen()).toBeNull()
  })

  it('übersteht kaputte Einträge', () => {
    sessionStorage.setItem('mxoffen', '{kaputt')
    expect(offenLesen()).toBeNull()
    sessionStorage.setItem('mxoffen', '{"cwd":"/x"}')
    expect(offenLesen()).toBeNull()
  })
})
