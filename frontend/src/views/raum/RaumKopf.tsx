import { useTranslation } from 'react-i18next'
import { useVersion } from '@/api/system'
import { BeendenKnopf } from '@/components/layout/Beenden'
import { useSettings } from '@/stores/settings'
import type { Ansicht } from './stationen'
import s from './Raum.module.css'

/** Lautsprecher wie ⚙ und ⏻: eine Linie in der Schriftfarbe, kein buntes Emoji. */
function Lautsprecher({ aus }: { aus: boolean }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={{ verticalAlign: 'middle' }}
    >
      <path d="M2.5 6h2.5l3.5-3v10l-3.5-3h-2.5z" />
      {aus ? (
        <path d="M11 6l3.5 4M14.5 6L11 10" />
      ) : (
        <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.6a6 6 0 0 1 0 8.8" />
      )}
    </svg>
  )
}

export function RaumKopf({
  ansicht,
  setAnsicht,
}: {
  ansicht: Ansicht | null
  setAnsicht: (ansicht: Ansicht | null) => void
}) {
  const { t } = useTranslation()
  const version = useVersion()
  // Lautsprecher im Kopf: alles an bzw. alles aus (fein in ⚙ → Aussehen).
  const sound = useSettings((st) => st.settings.sound)
  const saveSettings = useSettings((st) => st.save)
  const stumm = !sound.effekte && !sound.musik
  return (
    <header className={s.kopf}>
      <span className={s.marke}>
        <b>◢◤</b> CONSTRUCT
        {version.data?.version && <small className={s.version}>{version.data.version}</small>}
      </span>
      <span className={s.kopfRechts}>
        <button
          type="button"
          className={s.knopfRund}
          onClick={() => void saveSettings({ sound: { effekte: stumm, musik: stumm } })}
          title={stumm ? t('Ton an') : t('Ton aus')}
          aria-label={stumm ? t('Ton an') : t('Ton aus')}
          aria-pressed={!stumm}
        >
          <Lautsprecher aus={stumm} />
        </button>
        <button
          type="button"
          className={`${s.knopfRund} ${ansicht === 'einstellungen' ? s.knopfRundAn : ''}`}
          onClick={() => setAnsicht(ansicht === 'einstellungen' ? null : 'einstellungen')}
          title={t('Einstellungen')}
          aria-label={t('Einstellungen')}
        >
          ⚙
        </button>
        <BeendenKnopf className={`${s.knopfRund} ${s.knopfAus}`} />
      </span>
    </header>
  )
}
