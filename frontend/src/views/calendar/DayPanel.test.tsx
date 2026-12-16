import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import type { KalEintrag } from '@/api/calendar'
import { initI18n } from '@/lib/i18n'
import { DayPanel } from './DayPanel'

beforeAll(() => initI18n('de'))

const basis = { notes: '', repeat: '' as const, prompt: '', created: '' }

it('externe Termine: mit Quelle markiert, ohne Löschen', () => {
  const events: KalEintrag[] = [
    { ...basis, id: 'e1', date: '2027-01-05', time: '10:00', title: 'Eigener' },
    {
      ...basis,
      id: 'ext:x1:2027-01-05',
      date: '2027-01-05',
      time: '',
      title: 'Erfundener Geburtstag',
      extern: { quelle: 'Testquelle', jaehrlich: true },
    },
  ]
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <DayPanel ds="2027-01-05" events={events} act={[]} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
  expect(screen.getByText('Testquelle')).toBeVisible()
  // Nur der eigene Termin lässt sich löschen.
  expect(screen.getAllByTitle('löschen')).toHaveLength(1)
  expect(screen.getByText('Erfundener Geburtstag').closest('div')).not.toHaveTextContent('✕')
  expect(screen.getByText('🔁')).toBeVisible()
})
