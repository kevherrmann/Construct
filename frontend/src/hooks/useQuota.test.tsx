import { render, screen } from '@testing-library/react'
import type { Usage } from '@/api/system'
import { Hud } from '@/components/layout/Hud'
import { initI18n } from '@/lib/i18n'
import { WandKontingent } from '@/views/raum/Raumdetails'

let query: { isError: boolean; data?: Usage }
vi.mock('@/api/system', () => ({
  useAuthStatus: () => ({ data: { cli: true, ok: true } }),
  useUsage: () => query,
  useCodexUsage: () => ({}),
}))
vi.mock('@/stores/chat', () => ({ useChat: () => 'claude' }))

beforeAll(() => {
  initI18n('de')
})

function Anzeigen() {
  return (
    <>
      <Hud />
      <WandKontingent welt={{ w: 2048, h: 1152 }} />
    </>
  )
}

it('ersetzt die Ladepunkte bei einem ersten Abfragefehler durch Striche', () => {
  query = { isError: false }
  const { rerender } = render(<Anzeigen />)
  expect(screen.getByText('5h …')).toBeInTheDocument()
  query = { isError: true }
  rerender(<Anzeigen />)
  expect(screen.getByText('5h —')).toHaveAttribute('title', 'Limits nicht abrufbar: keine Daten')
  expect(screen.getByText('7 Tage —')).toBeInTheDocument()
})

it('verwirft alte Limits, Werte und Resetzeiten in HUD und Raum bis zur Erholung', () => {
  const data = {
    available: true,
    limit_hit: 1800000000,
    seven_day: { percent: 73, resets_at: '2026-12-13T20:58:54Z' },
  }
  query = { isError: false, data }
  const { container, rerender } = render(<Anzeigen />)
  expect(screen.getAllByText('73%')).toHaveLength(2)
  query = { isError: true, data }
  rerender(<Anzeigen />)
  expect(container.textContent).not.toMatch(/73%|Limit|Reset|…/i)
  expect(screen.getAllByText('—')).toHaveLength(2)
  query = { isError: false, data }
  rerender(<Anzeigen />)
  expect(screen.getAllByText('73%')).toHaveLength(2)
})
