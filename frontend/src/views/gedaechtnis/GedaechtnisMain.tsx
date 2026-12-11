import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { useGedaechtnis, useNotiz, type Kante, type Knoten } from '@/api/gedaechtnis'
import { MarkdownBubble } from '@/components/chat/MarkdownBubble'
import { useSettings } from '@/stores/settings'
import { Graph } from './Graph'
import { akzentFarbe, beschriftung, projekte, useGedaechtnisUi, verweiseLesbar } from './store'
import s from './Gedaechtnis.module.css'

// Links das Netz, rechts die angeklickte Notiz. Die Auswahl steht in der URL
// (?id=…), so überlebt sie ein Neuladen und lässt sich verlinken.
export function GedaechtnisMain() {
  const { t } = useTranslation()
  const { data, isPending, error } = useGedaechtnis()
  const [params, setParams] = useSearchParams()
  const id = params.get('id')
  const aus = useGedaechtnisUi((st) => st.aus)
  const suche = useGedaechtnisUi((st) => st.suche)
  // Themenwechsel ändert die Akzentfarbe; die Einstellungen lösen das Neuzeichnen aus.
  const thema = useSettings((st) => st.settings.theme)
  const akzent = useMemo(() => akzentFarbe(), [thema]) // eslint-disable-line react-hooks/exhaustive-deps

  const alle = data?.knoten
  const farben = useMemo(
    () => new Map(projekte(alle ?? [], akzent).map((p) => [p.name, p.farbe])),
    [alle, akzent],
  )
  const knoten = useMemo(() => (alle ?? []).filter((k) => !aus[k.projekt]), [alle, aus])
  const kanten = useMemo(() => {
    const da = new Set(knoten.map((k) => k.id))
    return (data?.kanten ?? []).filter((k) => da.has(k.von) && da.has(k.zu))
  }, [knoten, data?.kanten])

  const waehle = (neu: string | null) =>
    setParams(neu ? { id: neu } : {}, { replace: !!id && !!neu })

  if (isPending) return <div className={s.hinweis}>{t('⟲ lade…')}</div>
  if (error) return <div className={s.hinweis}>{(error as Error).message}</div>
  if (!alle?.length)
    return (
      <div className={s.hinweis}>
        {t('Noch nichts gemerkt. Sag im Chat „merk dir …“, dann erscheint hier die erste Notiz.')}
      </div>
    )

  const gewaehlt = alle.find((k) => k.id === id) ?? null
  return (
    <div className={s.seite}>
      <div className={s.buehne}>
        <Graph
          knoten={knoten}
          kanten={kanten}
          farben={farben}
          gewaehlt={gewaehlt?.id ?? null}
          suche={suche}
          onWaehle={waehle}
        />
        <div className={s.zahl}>
          {knoten.length} {t('Notizen')} · {kanten.length} {t('Verknüpfungen')}
        </div>
      </div>
      {gewaehlt && (
        <NotizFeld
          k={gewaehlt}
          alle={alle}
          kanten={data.kanten}
          farbe={farben.get(gewaehlt.projekt) ?? akzent}
          onWaehle={waehle}
        />
      )}
    </div>
  )
}

function NotizFeld({
  k,
  alle,
  kanten,
  farbe,
  onWaehle,
}: {
  k: Knoten
  alle: Knoten[]
  kanten: Kante[]
  farbe: string
  onWaehle: (id: string | null) => void
}) {
  const { t, i18n } = useTranslation()
  const notiz = useNotiz(k.id)
  const arten: Record<string, string> = {
    user: t('Über dich'),
    feedback: t('Rückmeldung'),
    project: t('Projekt'),
    reference: t('Verweis'),
    index: t('Inhaltsverzeichnis'),
  }
  const nachbarn = [
    ...new Set(kanten.flatMap((x) => (x.von === k.id ? [x.zu] : x.zu === k.id ? [x.von] : []))),
  ]
    .map((nid) => alle.find((a) => a.id === nid))
    .filter((a): a is Knoten => !!a)
    .sort((a, b) => beschriftung(a).localeCompare(beschriftung(b)))
  const datum = k.geaendert
    ? new Date(k.geaendert * 1000).toLocaleDateString(i18n.language, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      })
    : ''

  return (
    <aside className={s.feld} aria-label={k.titel}>
      <div className={s.kopf}>
        <span className={s.punkt} style={{ background: farbe }} />
        <span className={s.projekt}>{k.projekt}</span>
        {arten[k.art] && <span className={s.art}>{arten[k.art]}</span>}
        <span className={s.datum}>{datum}</span>
        <button
          type="button"
          className={s.zu}
          onClick={() => onWaehle(null)}
          aria-label={t('Schließen')}
        >
          ✕
        </button>
      </div>
      <h2 className={s.titel}>{k.titel}</h2>
      {k.beschreibung && <p className={s.beschreibung}>{k.beschreibung}</p>}
      {notiz.isPending ? (
        <div className={s.hinweis}>{t('⟲ lade…')}</div>
      ) : (
        <MarkdownBubble
          key={k.id}
          text={verweiseLesbar(notiz.data?.text || t('(leer / nicht lesbar)'))}
        />
      )}
      {nachbarn.length > 0 && (
        <div className={s.nachbarn}>
          <div className={s.nTitel}>{t('Verknüpft mit')}</div>
          {nachbarn.map((n) => (
            <button type="button" key={n.id} className={s.chip} onClick={() => onWaehle(n.id)}>
              {beschriftung(n)}
            </button>
          ))}
        </div>
      )}
      {notiz.data?.pfad && <div className={s.pfad}>{notiz.data.pfad}</div>}
    </aside>
  )
}
