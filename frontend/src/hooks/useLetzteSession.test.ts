import type { SessionInfo } from '@/api/chat'
import type { Conv } from '@/stores/chat'
import { wiederZuOeffnen, zuMerken } from './useLetzteSession'

const info = (id: string, cwd: string): SessionInfo => ({
  id,
  project: '-home-x-projekt',
  cwd,
  title: 'Titel',
  renamed: false,
  mtime: 1,
  archived: false,
  agent: '',
})

describe('wiederZuOeffnen', () => {
  const liste = [info('s1', '/home/x/projekt'), info('s2', '/home/x/anderes')]

  it('öffnet nichts, wenn zuletzt ein neuer Chat offen war', () => {
    expect(wiederZuOeffnen(null, liste, {})).toBeNull()
  })

  it('öffnet die gemerkte Session aus der Liste, im gemerkten Ordner', () => {
    expect(wiederZuOeffnen({ id: 's2', cwd: '/home/x/tag' }, liste, {})).toEqual({
      ...liste[1],
      cwd: '/home/x/tag',
    })
    expect(wiederZuOeffnen({ id: 's2', cwd: '' }, liste, {})).toEqual(liste[1])
  })

  it('öffnet eine eben begonnene Session, die noch nicht in der Liste steht, wenn sie läuft', () => {
    const s = wiederZuOeffnen({ id: 'neu', cwd: '/home/x/projekt' }, liste, { neu: 'run-1' })
    expect(s).toMatchObject({ id: 'neu', cwd: '/home/x/projekt', project: '-home-x-projekt' })
  })

  it('öffnet keine Session, die es nicht mehr gibt', () => {
    expect(wiederZuOeffnen({ id: 'weg', cwd: '/home/x/projekt' }, liste, {})).toBeNull()
    expect(wiederZuOeffnen({ id: 'weg', cwd: '' }, liste, { weg: 'run-1' })).toBeNull()
  })
})

describe('zuMerken', () => {
  const conv = (p: Partial<Conv>) => ({ sessionId: null, cwd: null, busy: false, ...p }) as Conv

  it('merkt die offene Session mit ihrem Ordner', () => {
    expect(zuMerken(conv({ sessionId: 's1', cwd: '/x' }))).toEqual({ id: 's1', cwd: '/x' })
  })

  it('ein neuer Chat bleibt nach dem Neuladen ein neuer Chat', () => {
    expect(zuMerken(conv({}))).toBeNull()
  })

  it('lässt das Gemerkte stehen, solange beim Bearbeiten die neue ID noch aussteht', () => {
    expect(zuMerken(conv({ busy: true }))).toBeUndefined()
  })
})
