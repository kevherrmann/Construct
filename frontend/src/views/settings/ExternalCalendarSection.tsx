import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useExternalEvents } from '@/api/externalCalendar'
import { ExternFehler, entkoppeln, koppeln, normBasis } from '@/lib/externalCalendar'
import { useExternCalendar } from '@/stores/externalCalendar'
import { useSettings } from '@/stores/settings'
import { standText } from '@/views/calendar/dates'
import { Note, Section } from './parts'
import s from './Settings.module.css'

function fehlerText(t: TFunction, e: unknown) {
  if (e instanceof ExternFehler) {
    if (e.message) return e.message
    if (e.status === 0)
      return t(
        'Quelle nicht erreichbar. Läuft sie unter dieser Adresse, und erlaubt sie diese Seite als Herkunft (CORS)?',
      )
    return t('Koppeln fehlgeschlagen ({s}).', { s: e.status })
  }
  return t('Koppeln fehlgeschlagen.')
}

// Anders als alle anderen Abschnitte speichert dieser NICHT nach settings.json:
// Kopplung und Termine bleiben in diesem Browser (lib/externalCalendar.ts).
export function ExternalCalendarSection() {
  const { t, i18n } = useTranslation()
  const conf = useExternCalendar((st) => st.conf)
  const kachel = useSettings((st) => st.settings.tiles.kalender !== false)
  const ext = useExternalEvents()
  const [basis, setBasis] = useState(conf.basis)
  const [code, setCode] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  const verbinden = async () => {
    const b = normBasis(basis)
    if (!b)
      return setNote(
        '⚠ ' + t('Bitte die http(s)-Adresse der Quelle angeben, nicht die von CONSTRUCT.'),
      )
    const c = code.replace(/\s+/g, '')
    if (!/^\d{6}$/.test(c)) return setNote('⚠ ' + t('Der Code hat 6 Ziffern.'))
    setBusy(true)
    setNote(t('⟲ kopple …'))
    try {
      const r = await koppeln(b, c)
      useExternCalendar.getState().gekoppelt(b, r.schluessel, r.quelle)
      setBasis(b)
      setCode('')
      setNote(t('✓ gekoppelt'))
    } catch (e) {
      setNote('⚠ ' + fehlerText(t, e))
    } finally {
      setBusy(false)
    }
  }

  const trennen = async () => {
    setBusy(true)
    await entkoppeln(conf)
    useExternCalendar.getState().entkoppelt()
    setBusy(false)
    setNote(t('Entkoppelt.'))
  }

  const stand = ext.abgerufen ? standText(i18n.language, ext.abgerufen) : ''
  const status = !kachel
    ? t('Die Kalender-Kachel ist aus: es wird nichts abgerufen und nichts gezeigt.')
    : ext.zustand === 'veraltet'
      ? stand
        ? t('Nicht erreichbar, Stand {z}', { z: stand })
        : t('Nicht erreichbar')
      : ext.zustand === 'laedt'
        ? t('lädt …')
        : t('Stand {z}, {n} Termine geladen', { z: stand, n: ext.termine.length })

  return (
    <Section id="extkalender">
      <div className={s.d} style={{ marginBottom: 10 }}>
        {t(
          'Zeigt Termine einer anderen Anwendung (zum Beispiel deiner Assistentin) im Kalender, auf der Startseite und an der Uhr, nur lesend und klar markiert. Gilt nur für diesen Browser: Adresse und Geräteschlüssel liegen hier im Browser, die Termine gehen nicht an den CONSTRUCT-Server und nicht an den Assistenten.',
        )}
      </div>
      {conf.schluessel ? (
        <div className={s.row}>
          <span className={s.grow}>
            <span className={s.t}>
              {t('Gekoppelt mit {q}', { q: conf.quelle || t('Externer Kalender') })}
            </span>
            <span className={s.d}>
              {conf.basis} · {status}
            </span>
            <span className={s.actions}>
              <button
                type="button"
                className={s.btn}
                disabled={busy}
                onClick={() => void trennen()}
              >
                {t('Entkoppeln')}
              </button>
              <Note text={note} />
            </span>
          </span>
        </div>
      ) : (
        <>
          {conf.ungueltig && (
            <div className={s.row}>
              <span className={s.grow}>
                <span className={s.t}>
                  ⚠ {t('Kopplung mit {q} ungültig.', { q: conf.quelle || t('Externer Kalender') })}
                </span>
                <span className={s.d}>
                  {t(
                    'Die Quelle hat diesen Browser nicht mehr angenommen (widerrufen oder neu eingerichtet). Bitte mit einem neuen Code koppeln.',
                  )}
                </span>
              </span>
            </div>
          )}
          <div className={s.row}>
            <span className={s.grow}>
              <span className={s.t}>{t('Adresse der Quelle')}</span>
              <span className={s.actions} style={{ marginTop: 8 }}>
                <input
                  className={s.in}
                  spellCheck={false}
                  autoComplete="off"
                  style={{ width: '100%', maxWidth: 320 }}
                  value={basis}
                  aria-label={t('Adresse der Quelle')}
                  onChange={(e) => setBasis(e.target.value)}
                />
              </span>
            </span>
          </div>
          <div className={s.row}>
            <span className={s.grow}>
              <span className={s.t}>{t('Kopplungscode')}</span>
              <span className={s.d}>
                {t(
                  'Den 6-stelligen Code zeigt die Quelle in ihrer eigenen Oberfläche an. Er gilt 10 Minuten.',
                )}
              </span>
              <span className={s.actions} style={{ marginTop: 8 }}>
                <input
                  className={s.in}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  spellCheck={false}
                  maxLength={7}
                  placeholder="123456"
                  style={{ width: 110 }}
                  value={code}
                  aria-label={t('Kopplungscode')}
                  onChange={(e) => setCode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void verbinden()
                  }}
                />{' '}
                <button
                  type="button"
                  className={s.btn}
                  disabled={busy}
                  onClick={() => void verbinden()}
                >
                  {t('Koppeln')}
                </button>
                <Note text={note} />
              </span>
            </span>
          </div>
        </>
      )}
    </Section>
  )
}
