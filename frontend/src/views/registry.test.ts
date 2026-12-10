import { VIEWS } from './registry'

// Schutz gegen doppelte Menüpunkte (passiert leicht beim Zusammenführen).
it('jede Ansicht kommt genau einmal vor, in der Reihenfolge des Menüs', () => {
  expect(VIEWS.map((v) => v.key)).toEqual([
    'chat',
    'tickets',
    'personal',
    'skills',
    'calendar',
    'mail',
    'dokumente',
    'gedaechtnis',
    'mcp',
    'settings',
  ])
})
