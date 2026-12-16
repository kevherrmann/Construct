import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import type { ExternTermine } from '@/api/externalCalendar'
import { standText } from './dates'
import s from './Extern.module.css'

/** Kleines Etikett mit dem Namen der Quelle: externe Termine sind nur zu
 *  sehen, nicht zu ändern, und sollen nie mit eigenen verwechselt werden. */
export function ExternEtikett({ quelle }: { quelle: string }) {
  const { t } = useTranslation()
  return (
    <span className={s.etikett} title={t('aus {q}, nur Anzeige', { q: quelle })}>
      {quelle || t('extern')}
    </span>
  )
}

/** Dezente Statuszeile, nur wenn mit dem externen Kalender etwas nicht stimmt. */
export function ExternHinweis({ ext }: { ext: ExternTermine }) {
  const { t, i18n } = useTranslation()
  const nav = useNavigate()
  if (ext.zustand === 'veraltet')
    return (
      <div className={s.hinweis} role="status">
        {ext.abgerufen
          ? t('{q} nicht erreichbar, Stand {z}', {
              q: ext.quelle || t('Externer Kalender'),
              z: standText(i18n.language, ext.abgerufen),
            })
          : t('{q} nicht erreichbar', { q: ext.quelle || t('Externer Kalender') })}
      </div>
    )
  if (ext.zustand === 'ungueltig')
    return (
      <div className={s.hinweis} role="status">
        {t('Kopplung mit {q} ungültig.', { q: ext.quelle || t('Externer Kalender') })}{' '}
        <button type="button" className={s.link} onClick={() => nav('/settings?tab=extkalender')}>
          {t('Neu koppeln')}
        </button>
      </div>
    )
  return null
}
