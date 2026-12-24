import { trServer } from '@/lib/serverText'
import { useTranslation } from 'react-i18next'
import { useAuthStatus, type AuthStatus, type UsageWindow } from '@/api/system'
import { useQuota } from '@/hooks/useQuota'
import { locale } from '@/lib/i18n'
import { useSettings } from '@/stores/settings'
import s from './Hud.module.css'

function UsageChip({
  label,
  u,
  title,
  remaining = false,
}: {
  label: string
  u?: UsageWindow
  title?: string
  remaining?: boolean
}) {
  const { t } = useTranslation()
  const lang = useSettings((st) => st.boot.lang)
  if (!u || u.percent == null)
    return (
      <span className={s.chip} title={u ? t('keine Daten') : title}>
        {label} {u ? '—' : '…'}
      </span>
    )
  const p = Math.max(0, Math.min(100, Math.round(u.percent)))
  const value = remaining ? 100 - p : p
  const base = [title, t('{p}% verbraucht', { p })].filter(Boolean).join(' · ')
  const level = p >= 85 ? s.crit : p >= 60 ? s.warn : ''
  const tooltip = u.resets_at
    ? (base ? base + ' · ' : '') +
      t('Reset: {t} Uhr', {
        t: new Date(u.resets_at).toLocaleString(locale(lang), {
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
      })
    : base
  return (
    <span className={`${s.chip} ${level}`} title={tooltip}>
      {label}
      <span className={s.bar}>
        <i style={{ width: `${value}%` }} />
      </span>
      <b>{remaining ? t('{p}% übrig', { p: value }) : `${p}%`}</b>
    </span>
  )
}

// Limits des Anthropic-Kontos und Anmeldestatus oben rechts.
/** Ganze Tage bis zum Ende der Anmeldung, wenn es in höchstens 10 Tagen so weit ist. */
function bisLoginEnde(ende?: number): number | null {
  if (!ende) return null
  const tage = Math.floor((ende * 1000 - Date.now()) / 86_400_000)
  return tage <= 10 ? Math.max(tage, 0) : null
}

export function Hud({
  onAuthClick,
}: {
  onAuthClick?: (auth: Pick<AuthStatus, 'cli' | 'can_web_login'>) => void
}) {
  const { t } = useTranslation()
  const lang = useSettings((st) => st.boot.lang)
  const boot = useSettings((st) => st.boot)
  const auth = useAuthStatus()
  const { abo, visible, usage } = useQuota(auth.data?.cli !== false)
  const pre = abo ? 'ChatGPT ' : ''
  const wem = abo ? t('ChatGPT-Abo') + ': ' : ''

  let authChip
  if (auth.isError) authChip = { cls: s.crit, text: '🔑 ?', title: '' }
  else if (!auth.data) authChip = { cls: '', text: '🔑 …', title: t('Claude-Anmeldung') }
  // Kein Claude Code ist kein Fehler, sondern ein Zustand: wer nur über einen
  // externen Anbieter chattet, soll hier keinen Alarm sehen.
  else if (!auth.data.cli)
    authChip = {
      cls: '',
      text: t('🔑 OHNE CLAUDE'),
      title: t(
        'Claude Code ist nicht installiert — der Chat läuft über den Anbieter aus dem 🧠-Menü. Klicken für die Anleitung.',
      ),
    }
  else if (auth.data.ok && auth.data.konto === false)
    // Chat läuft, aber nur über einen Token: Chrome und die claude.ai-Connectors
    // fehlen dann, ohne dass claude es meldet.
    authChip = {
      cls: s.warn,
      text: t('🔑 OHNE CHROME'),
      title: t(
        'Nur mit Langzeit-Token angemeldet — Chrome-Werkzeuge und claude.ai-Connectors fehlen. Klicken und neu anmelden.',
      ),
    }
  else if (auth.data.ok && bisLoginEnde(auth.data.login_ende) !== null) {
    // Die claude.ai-Anmeldung endet bald: dann stünde der Chat eines Tages
    // einfach still. Zehn Tage vorher warnen, wie Claude Code selbst.
    const tage = bisLoginEnde(auth.data.login_ende)!
    const am = new Date((auth.data.login_ende ?? 0) * 1000).toLocaleDateString(locale(lang))
    authChip = {
      cls: tage <= 2 ? `${s.crit} ${s.alert}` : s.warn,
      text:
        tage < 1
          ? t('🔑 ENDET HEUTE')
          : tage === 1
            ? t('🔑 NOCH 1 TAG')
            : t('🔑 NOCH {n} TAGE', { n: tage }),
      title: t('Die Claude-Anmeldung endet am {d}. Klicken und neu anmelden.', { d: am }),
    }
  } else if (auth.data.ok)
    authChip = {
      cls: '',
      text: '🔑 OK',
      title: t('Angemeldet') + t(' — klicken zum Neu-Anmelden'),
    }
  else
    authChip = {
      cls: `${s.crit} ${s.alert}`,
      text: t('🔑 LOGIN NÖTIG'),
      title: t('Anmeldung abgelaufen — klicken zum Einloggen'),
    }

  const u = usage.isError ? undefined : usage.data
  let limitChips = null
  if (visible) {
    if (u?.limit_hit) {
      const until = new Date(u.limit_hit * 1000).toLocaleTimeString(locale(lang), {
        hour: '2-digit',
        minute: '2-digit',
      })
      limitChips = (
        <>
          <span
            className={`${s.chip} ${s.crit} ${s.alert}`}
            title={wem + t('Nutzungs-Limit erreicht, Reset um {t} Uhr', { t: until })}
          >
            {pre + t('⛔ Limit — bis {t}', { t: until })}
          </span>
          <UsageChip
            remaining={abo}
            label={pre + t('7 Tage')}
            u={u.seven_day}
            title={wem + t('Auslastung der Woche')}
          />
        </>
      )
    } else if (usage.isError || (u && !u.available)) {
      const reason = usage.isError ? t('keine Daten') : trServer(u?.reason) || '?'
      const title = wem + t('Limits nicht abrufbar: {r}', { r: reason })
      limitChips = (
        <>
          <span className={s.chip} title={title}>
            {pre}5h —
          </span>
          <span className={s.chip} title={title}>
            {pre + t('7 Tage')} —
          </span>
        </>
      )
    } else
      limitChips = (
        <>
          <UsageChip
            remaining={abo}
            label={pre + '5h'}
            u={u?.five_hour}
            title={wem + t('Auslastung des 5-Stunden-Fensters')}
          />
          <UsageChip
            remaining={abo}
            label={pre + t('7 Tage')}
            u={u?.seven_day}
            title={wem + t('Auslastung der Woche')}
          />
        </>
      )
  }

  return (
    <span className={s.hud}>
      {limitChips}
      <button
        type="button"
        className={`${s.chip} ${s.click} ${authChip.cls}`}
        title={authChip.title}
        // Ohne Antwort vom Server gilt, was die Seite beim Laden mitbekam.
        onClick={() =>
          onAuthClick?.(auth.data ?? { cli: boot.claude, can_web_login: boot.web_login })
        }
      >
        {authChip.text}
      </button>
    </span>
  )
}
