import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useDruckAktionen, useDruckStatus, useModelle } from '@/api/druck'
import { useUi } from '@/stores/ui'
import { zustand } from './format'
import { useDruckAnsicht } from './store'
import s from './Druck.module.css'

// Seitenleiste: neues Modell, dann alle Modelle im Druckordner (neueste oben).
export function DruckSide() {
  const { t } = useTranslation()
  const { data: modelle = [] } = useModelle()
  const st = useDruckStatus().data
  const { offen, oeffne } = useDruckAnsicht()
  const zu = useUi((x) => x.setSideOpen)
  const act = useDruckAktionen()
  const [neu, setNeu] = useState<string | null>(null)
  const [fehler, setFehler] = useState('')

  const anlegen = async () => {
    const name = (neu ?? '').trim()
    if (!name) return setNeu(null)
    setFehler('')
    try {
      const r = await act.neu.mutateAsync(name)
      oeffne(r.name)
      setNeu(null)
      zu(false)
    } catch (e) {
      setFehler((e as Error).message)
    }
  }

  const titel: Record<string, string> = {
    offen: t('Noch nicht gebaut'),
    fehler: t('Fehler beim Bauen'),
    alt: t('Geändert, neu bauen'),
    gut: t('Druckbar'),
    warn: t('Hat Probleme'),
  }

  return (
    <div>
      {neu === null ? (
        <button
          type="button"
          className={s.add}
          disabled={!st?.forma}
          title={st && !st.forma ? t('forma ist nicht installiert') : undefined}
          onClick={() => setNeu('')}
        >
          + {t('NEUES MODELL')}
        </button>
      ) : (
        <form
          className={s.neuForm}
          onSubmit={(e) => {
            e.preventDefault()
            void anlegen()
          }}
        >
          <input
            className={s.feld}
            autoFocus
            placeholder={t('Name, z. B. halter')}
            value={neu}
            onChange={(e) => setNeu(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setNeu(null)}
          />
          <button type="submit" className={s.knopf} disabled={act.neu.isPending}>
            {t('Anlegen')}
          </button>
        </form>
      )}
      {fehler && <div className={s.fehlerKlein}>{fehler}</div>}

      <div className={s.trenner}>{t('MODELLE')}</div>
      {modelle.length === 0 && (
        <div className={s.leerKlein}>{t('Noch keine Modelle im Ordner')}</div>
      )}
      {modelle.map((m) => {
        const z = zustand(m)
        return (
          <button
            key={m.name}
            type="button"
            className={`${s.punkt} ${offen === m.name ? s.sel : ''}`}
            onClick={() => (oeffne(m.name), zu(false))}
            title={titel[z]}
          >
            <span className={`${s.ampel} ${s[z]}`} />
            <span className={s.name}>{m.name}</span>
            <span className={s.art}>{m.art}</span>
          </button>
        )
      })}
      {st && (
        <div className={s.stand}>
          <div title={st.ordner}>📁 {st.ordner}</div>
          {st.version && <div>{st.version}</div>}
        </div>
      )}
    </div>
  )
}
