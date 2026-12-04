import { trServer } from '@/lib/serverText'
import { memo, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Block, BotItem, ChatItem, NoteText, SysBody, UserItem } from '@/lib/chat/types'
import { datumsFormat, fileExt, fmtDur, fmtMsgTime, fmtNum, isImage } from '@/lib/format'
import { MODES } from '@/lib/chat/models'
import { useChat } from '@/stores/chat'
import { say, stopSay, useSayState } from '@/lib/audio'
import { ohneMarke } from '@/lib/chat/marken'
import { blockKeys } from '@/lib/chat/blockKeys'
import { speakableText } from '@/lib/chat/speak'
import { schritteText } from '@/lib/chat/verlauf'
import { useSettings } from '@/stores/settings'
import { AntwortId } from './antwortId'
import { RichMarkdown } from './GenUi'
import { Markdown } from './Markdown'
import { ToolBox } from './ToolBox'
import s from './Message.module.css'

function useNote() {
  const { t } = useTranslation()
  return (n: NoteText) => t(n.key, n.params)
}

function Avatar({ user }: { user: boolean }) {
  const { t } = useTranslation()
  const avatars = useSettings((st) => st.settings.avatars)
  const userName = useSettings((st) => st.boot.user || st.settings.names.user)
  const img = user ? avatars.user : avatars.assistant || '/static/cody.png'
  // Ohne eigenes Foto steht der Anfangsbuchstabe im Kreis — ein leerer Kreis
  // sähe aus, als wäre ein Bild kaputt.
  return (
    <div
      className={`${s.avatar} ${user ? s.avatarUser : ''}`}
      style={img ? { backgroundImage: `url("${img}")` } : undefined}
    >
      {user && !img ? (userName || t('Du')).slice(0, 1).toUpperCase() : null}
    </div>
  )
}

function SayButton({ id, text }: { id: string; text: () => string }) {
  const { t } = useTranslation()
  const { owner, phase, error } = useSayState()
  const mine = owner === id && phase !== 'idle'
  const err = error?.owner === id ? trServer(error.message) : null
  const click = () => (mine ? stopSay() : void say(text(), { owner: id }).catch(() => {}))
  return (
    <>
      <button
        type="button"
        className={`${s.say} ${mine ? s.sayOn : ''}`}
        title={err ?? t('Vorlesen')}
        onClick={click}
      >
        {err ? '⚠' : mine ? (phase === 'loading' ? '⏳' : '⏹') : '🔊'}
      </button>
      {err && <span className={s.sayErr}>{err}</span>}
    </>
  )
}

function Time({ ts }: { ts: number }) {
  const { i18n } = useTranslation()
  return (
    <time
      className={s.time}
      dateTime={new Date(ts).toISOString()}
      title={datumsFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(ts)}
    >
      {fmtMsgTime(ts, i18n.language)}
    </time>
  )
}

function Frame({
  user,
  children,
  say,
  ts,
  uuid,
}: {
  user: boolean
  children: ReactNode
  say?: { id: string; text: () => string }
  ts?: number
  uuid?: string
}) {
  const assistant = useSettings((st) => st.boot.assistant)
  const userName = useSettings((st) => st.boot.user || st.settings.names.user)
  const { t } = useTranslation()
  return (
    <div className={`${s.msg} ${user ? s.user : s.bot}`} data-uuid={uuid}>
      <Avatar user={user} />
      <div className={s.col}>
        <div className={s.who}>
          {(user ? userName || t('Du') : assistant).toUpperCase()}
          {ts != null && <Time ts={ts} />}
          {say && <SayButton {...say} />}
        </div>
        {children}
      </div>
    </div>
  )
}

function Attachments({ urls }: { urls: string[] }) {
  return (
    <>
      {urls.map((u) =>
        isImage(u) ? (
          <img key={u} src={u} alt="" />
        ) : (
          <a key={u} className={s.att} href={u} target="_blank" rel="noreferrer">
            📄 {fileExt(u) || '?'}
          </a>
        ),
      )}
    </>
  )
}

// Eigene Nachricht bearbeiten & neu senden — spart Tokens, wenn man Cody
// gestoppt hat und den Auftrag nur korrigieren will.
function UserMessage({ item, busy }: { item: UserItem; busy: boolean }) {
  const { t } = useTranslation()
  const resend = useChat((st) => st.resend)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(item.text)
  const ta = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    const el = ta.current
    if (!editing || !el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 300)}px`
  }, [editing, draft])
  useEffect(() => {
    if (!editing) return
    const el = ta.current
    el?.focus()
    el?.setSelectionRange(el.value.length, el.value.length)
  }, [editing])

  const submit = () => {
    setEditing(false)
    if (draft.trim() && !busy) resend(item.id, draft)
  }
  return (
    <Frame user ts={item.ts} uuid={item.uuid}>
      <div className={s.bubble}>
        {editing ? (
          <>
            <textarea
              ref={ta}
              className={s.editbox}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setEditing(false)
                } else if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  submit()
                }
              }}
            />
            <div className={s.editbar}>
              <button type="button" className={s.ebCancel} onClick={() => setEditing(false)}>
                {t('Abbrechen')}
              </button>
              <button type="button" className={s.ebSend} onClick={submit}>
                {t('↺ Neu senden')}
              </button>
            </div>
          </>
        ) : (
          <>
            <Markdown text={item.text} />
            <Attachments urls={item.urls} />
            {item.editable && !busy && (
              <button
                type="button"
                className={s.edit}
                title={t('Bearbeiten & neu senden')}
                onClick={() => {
                  setDraft(item.text)
                  setEditing(true)
                }}
              >
                ✎
              </button>
            )}
          </>
        )}
      </div>
    </Frame>
  )
}

// Headless kann niemand „Erlauben“ klicken: was der Modus nicht erlaubt, scheitert.
// Statt nur ✗ am Werkzeug steht am Zugende, woran es lag, und ein Knopf hilft weiter.
function Verweigert({ names }: { names: string[] }) {
  const { t } = useTranslation()
  const mode = useChat((st) => st.mode)
  const setMode = useChat((st) => st.setMode)
  const name = t((MODES.find((m) => m.v === mode) ?? MODES[0]).l)
  return (
    <div className={s.verweigert}>
      🔒 {t('Nicht erlaubt im Modus {mode}: {names}', { mode: name, names: names.join(', ') })}
      {mode === 'bypassPermissions' ? (
        <span> · {t('Auto ist an, schick die Nachricht einfach nochmal.')}</span>
      ) : (
        <button type="button" onClick={() => setMode('bypassPermissions')}>
          {t('⚡ Auto einschalten')}
        </button>
      )}
    </div>
  )
}

// memo: solange eine Antwort wächst, zeichnet ihre Blase bei jedem Bild neu.
// Ohne memo liefen alle Blöcke des Zugs mit, auch die tausend Werkzeugkarten
// darüber (gemessen bei 1000 Schritten: 6,4 s statt 2,3 s Rechenzeit für
// dieselbe Antwort, 12 statt 30 Bilder pro Sekunde). Der Reducer lässt
// unveränderte Blöcke als dieselben Objekte stehen, der Vergleich greift also.
export const BlockView = memo(function BlockView({ block }: { block: Block }) {
  const { t } = useTranslation()
  const note = useNote()
  switch (block.t) {
    case 'text':
      return (
        <RichMarkdown className={s.seg} text={ohneMarke(block.text)} streaming={block.streaming} />
      )
    case 'schritte':
      return (
        <div className={s.schritte} title={t('Werkzeugaufrufe an dieser Stelle')}>
          › {schritteText(block.schritte)}
        </div>
      )
    case 'thinkmark':
      return <div className={s.thinkmark}>{t('💭 nachgedacht')}</div>
    case 'tool':
      return <ToolBox block={block} />
    case 'skill':
      return (
        <div className={s.skill}>
          🧠 <b>{block.kind === 'used' ? t('Skill genutzt') : t('Skill gespeichert')}</b>
          {block.label ? (
            <>
              : <span>{block.label}</span>
            </>
          ) : null}
        </div>
      )
    case 'stats':
      return (
        <div
          className={s.statline}
          title={t(
            'Dauer · Output-Tokens dieser Antwort · gelesener Kontext (großteils Cache) · Modell',
          )}
        >
          ⏱ {fmtDur(block.durationMs)} · 🧮 {fmtNum(block.out)} Tokens
          {block.ctx ? ` · 📚 ${t('Kontext')} ${fmtNum(block.ctx)}` : ''}
          {block.model ? ` · 🧠 ${block.model}` : ''}
        </div>
      )
    case 'files':
      return (
        <div className={`${s.statline} ${s.files}`}>
          📁{' '}
          {block.paths.map((fp, i) => (
            <span key={fp}>
              {i > 0 && ' · '}
              <a
                href={`/api/file?path=${encodeURIComponent(fp)}`}
                target="_blank"
                rel="noreferrer"
                title={fp}
              >
                {fp.split('/').pop()}
              </a>
              <a href={`/api/file?path=${encodeURIComponent(fp)}&dl=1`} title={t('herunterladen')}>
                ⬇
              </a>
            </span>
          ))}
        </div>
      )
    case 'verweigert':
      return <Verweigert names={block.names} />
    case 'note':
      return <div className={s.note}>{note(block.note)}</div>
    case 'error':
      return (
        <div className={s.err}>
          {trServer(block.message.startsWith('⚠') ? block.message : `⚠ ${block.message}`)}
        </div>
      )
  }
})

function BotMessage({ item }: { item: BotItem }) {
  const { t } = useTranslation()
  const text = () => speakableText(item.blocks).trim()
  const keys = blockKeys(item.blocks)
  // Teilstücke einer geladenen Antwort (verlauf.ts, teileAn) teilen sich die id:
  // der Vorlesen-Knopf soll trotzdem nur an dem leuchten, der gedrückt wurde.
  const sayId = item.stueck ? `${item.id}#${item.stueck}` : item.id
  return (
    <Frame user={false} say={{ id: sayId, text }} ts={item.ts}>
      <AntwortId.Provider value={item.id}>
        <div className={s.bubble}>
          <div>
            {item.blocks.map((b, i) => (
              <BlockView key={keys[i]} block={b} />
            ))}
            {item.thinking && (
              <div className={s.thinking}>
                {t('Denke nach')}
                <span className={s.dot} />
                <span className={s.dot} />
                <span className={s.dot} />
              </div>
            )}
          </div>
        </div>
      </AntwortId.Provider>
    </Frame>
  )
}

function SysBox({ sys }: { sys: SysBody }) {
  const { t } = useTranslation()
  let body: ReactNode
  if (sys.type === 'help')
    body = (
      <>
        <b>{t('⌨ Befehle')}</b>
        <br />
        <code>/new</code> — {t('neue Session')}
        <br />
        <code>/clear</code> — {t('Ansicht leeren')}
        <br />
        <code>/model [name]</code> —{' '}
        {t('Modell wechseln (Claude, GPT, Gemini, DeepSeek, Ollama …)')}
        <br />
        <code>/llm</code> — {t('KI-Anbieter einrichten (API-Keys, Ollama-URL)')}
        <br />
        <code>/mode [auto|plan|bypassPermissions|default]</code> — {t('Modus wechseln')}
        <br />
        <code>/effort [low|medium|high|xhigh|max|standard]</code> —{' '}
        {t('Aufwand: wie gründlich Claude nachdenkt')}
        <br />
        <code>/folder [name]</code> — {t('Arbeitsordner wechseln')}
        <br />
        <code>/skills</code> — {t('Skills-Ansicht')}
        <br />
        <code>/login</code> — {t('bei Claude anmelden (wenn der Token abgelaufen ist)')}
        <br />
        <code>/help</code> — {t('diese Liste')}
        <br />
        <br />
        <span style={{ opacity: 0.7 }}>
          {t(
            'Hinweis: Claudes eingebaute Slash-Befehle funktionieren im Headless-Modus nicht — das hier sind eigene App-Befehle.',
          )}
        </span>
      </>
    )
  else
    body = (
      <>
        {t(sys.note.key, sys.note.params)}
        {sys.code?.length ? (
          <>
            {' '}
            {sys.code.map((c, i) => (
              <span key={c}>
                {i > 0 && ', '}
                <code>{c}</code>
              </span>
            ))}
          </>
        ) : null}
      </>
    )
  return (
    <div className={`${s.msg} ${s.bot}`}>
      <div className={s.helpbox}>{body}</div>
    </div>
  )
}

// memo: beim Streamen zeichnet die Chat-Ansicht bei jedem Bild neu. Ohne memo
// liefen alle Nachrichten mit, bei 300 Nachrichten 59 statt 6 ms pro Bild.
// Verlaufseinträge sind unveränderlich, nur die laufende Antwort ist neu.
export const ChatItemView = memo(function ChatItemView({
  item,
  busy,
}: {
  item: ChatItem
  busy: boolean
}) {
  const note = useNote()
  switch (item.kind) {
    case 'user':
      return <UserMessage item={item} busy={busy} />
    case 'bot':
      return <BotMessage item={item} />
    case 'note':
      return <div className={`${s.note} ${item.center ? s.center : ''}`}>{note(item.note)}</div>
    case 'sys':
      return <SysBox sys={item.sys} />
  }
})
