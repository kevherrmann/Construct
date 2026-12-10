import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router'
import { useGedaechtnis } from '@/api/gedaechtnis'
import { useSettings } from '@/stores/settings'
import { useUi } from '@/stores/ui'
import { akzentFarbe, passt, projekte, useGedaechtnisUi } from './store'
import s from './Gedaechtnis.module.css'

// Suche, dann die Projekte mit ihrer Farbe. Der Punkt blendet ein Projekt im
// Netz aus und ein, der Name klappt seine Notizen auf.
export function GedaechtnisSide() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { data, isPending } = useGedaechtnis()
  const { aus, offen, suche, umschalten, aufklappen, setSuche } = useGedaechtnisUi()
  const zu = useUi((x) => x.setSideOpen)
  const thema = useSettings((st) => st.settings.theme)
  const akzent = useMemo(() => akzentFarbe(), [thema]) // eslint-disable-line react-hooks/exhaustive-deps
  const alle = useMemo(() => data?.knoten ?? [], [data])
  const liste = useMemo(() => projekte(alle, akzent), [alle, akzent])
  const gewaehlt = params.get('id')

  const oeffne = (id: string) => {
    navigate(`/gedaechtnis?id=${encodeURIComponent(id)}`)
    zu(false)
  }

  let body
  if (isPending) body = <div className={s.sHinweis}>{t('⟲ lade…')}</div>
  else if (!alle.length) body = <div className={s.sHinweis}>{t('Noch keine Notizen')}</div>
  else
    body = liste.map((p) => {
      const notizen = alle
        .filter((k) => k.projekt === p.name && passt(k, suche))
        .sort(
          (a, b) =>
            Number(b.art === 'index') - Number(a.art === 'index') || a.titel.localeCompare(b.titel),
        )
      if (suche.trim() && !notizen.length) return null
      const auf = !!offen[p.name] || !!suche.trim()
      return (
        <div key={p.name}>
          <div className={s.ordner}>
            <button
              type="button"
              className={s.sichtbar}
              style={{ background: aus[p.name] ? 'transparent' : p.farbe, borderColor: p.farbe }}
              onClick={() => umschalten(p.name)}
              aria-pressed={!aus[p.name]}
              aria-label={aus[p.name] ? t('Im Netz einblenden') : t('Im Netz ausblenden')}
              title={aus[p.name] ? t('Im Netz einblenden') : t('Im Netz ausblenden')}
            />
            <button
              type="button"
              className={s.oName}
              onClick={() => aufklappen(p.name)}
              aria-expanded={auf}
            >
              <span className={s.pfeil}>{auf ? '▾' : '▸'}</span>
              <span className={s.oText}>{p.name}</span>
              <span className={s.anzahl}>{suche.trim() ? notizen.length : p.n}</span>
            </button>
          </div>
          {auf &&
            notizen.map((k) => (
              <button
                type="button"
                key={k.id}
                className={`${s.eintrag} ${k.id === gewaehlt ? s.aktiv : ''}`}
                onClick={() => oeffne(k.id)}
                title={k.beschreibung || undefined}
              >
                {k.titel}
              </button>
            ))}
        </div>
      )
    })

  return (
    <div>
      <div className={s.sHinweis}>
        {t('Was sich der Assistent über dich und deine Projekte gemerkt hat. Nur zum Ansehen.')}
      </div>
      <input
        className={s.suche}
        type="search"
        value={suche}
        onChange={(e) => setSuche(e.target.value)}
        placeholder={t('Im Gedächtnis suchen…')}
        aria-label={t('Im Gedächtnis suchen…')}
      />
      {body}
    </div>
  )
}
