import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { initI18n } from '@/lib/i18n'
import { KartenInhalt } from './RaumKarten'

const geladen = vi.hoisted(() => [] as string[])
vi.mock('@/views/calendar/CalendarSide', () => {
  geladen.push('CalendarSide')
  return { CalendarSide: () => <div>CalendarSide</div> }
})
vi.mock('@/views/calendar/CalendarMain', () => {
  geladen.push('CalendarMain')
  return { CalendarMain: () => <div>CalendarMain</div> }
})
vi.mock('@/views/mail/MailSide', () => {
  geladen.push('MailSide')
  return { MailSide: () => <div>MailSide</div> }
})
vi.mock('@/views/mail/MailMain', () => {
  geladen.push('MailMain')
  return { MailMain: () => <div>MailMain</div> }
})
vi.mock('@/views/skills/SkillsSide', () => {
  geladen.push('SkillsSide')
  return { SkillsSide: () => <div>SkillsSide</div> }
})
vi.mock('@/views/skills/SkillsMain', () => {
  geladen.push('SkillsMain')
  return { SkillsMain: () => <div>SkillsMain</div> }
})
vi.mock('@/views/mcp/McpSide', () => {
  geladen.push('McpSide')
  return { McpSide: () => <div>McpSide</div> }
})

vi.mock('@/views/personal/PersonalSide', () => {
  throw new Error('offline')
})
vi.mock('@/views/personal/PersonalMain', () => ({ PersonalMain: () => <div>Personal</div> }))

it('zeigt Ladefehler lokal und lässt die andere Spalte benutzbar', async () => {
  initI18n('de')
  render(<KartenInhalt panel="personal" onDone={vi.fn()} />)
  expect(await screen.findByRole('alert')).toHaveTextContent('Fehler')
  await screen.findByText('Personal')
})

it('lädt nur die geöffnete Karte und das Skill-Detail erst nach Auswahl', async () => {
  initI18n('de')
  expect(geladen).toEqual([])
  const karte = (panel: 'skills' | 'kalender' | 'mail' | 'mcp', url = '/') => (
    <MemoryRouter key={url} initialEntries={[url]}>
      <KartenInhalt panel={panel} onDone={vi.fn()} />
    </MemoryRouter>
  )
  const { rerender } = render(karte('skills'))
  expect(screen.getByRole('status')).toHaveTextContent('wird geladen…')
  await screen.findByText('SkillsSide')
  expect(geladen).toEqual(['SkillsSide'])
  rerender(karte('skills', '/?path=test'))
  await screen.findByText('SkillsMain')
  rerender(karte('kalender'))
  await screen.findByText('CalendarSide')
  await screen.findByText('CalendarMain')
  rerender(karte('mail'))
  await screen.findByText('MailSide')
  await screen.findByText('MailMain')
  rerender(karte('mcp'))
  await screen.findByText('McpSide')
})
