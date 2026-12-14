import { canDictate, startDictation, type Dictation } from '@/lib/dictation'
import { tipp } from '@/lib/klang'
import { trServer } from '@/lib/serverText'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router'
import { useFolders } from '@/api/chat'
import { useProviders } from '@/api/providers'
import { runCommand } from '@/lib/chat/commands'
import { entwurfLesen, entwurfMerken } from '@/lib/chat/merken'
import { fileExt, isImage } from '@/lib/format'
import { useChat, type Attachment } from '@/stores/chat'
import { useSettings } from '@/stores/settings'
import { useMedien } from '@/hooks/useMedien'
import { EinwurfWahl } from '@/components/firma/FirmaEinwurf'
import { useArbeitenderAuftrag, useEinwurf } from '@/components/firma/einwurf'
import { Pickers, type PickerName } from './Pickers'
import s from './Composer.module.css'

async function upload(f: File): Promise<Attachment> {
  const fd = new FormData()
  fd.append('file', f)
  let j: { path?: string; url?: string; name?: string; error?: string }
  try {
    j = await (await fetch('/api/upload', { method: 'POST', body: fd })).json()
  } catch {
    j = {}
  }
  if (!j.path || !j.url) throw new Error(j.error ?? 'Upload fehlgeschlagen')
  return { path: j.path, url: j.url, name: j.name ?? f.name }
}

/** `raum`: Fassung für den Construct-Raum — schwebende Sprechzeile ohne
 *  Auswahlleiste und Hinweis. Ordner, Modus und Modell liegen dort an den
 *  Stationen; `/model` & Co. öffnen sie über `onPicker`. */
export function Composer({
  raum = false,
  onPicker,
}: { raum?: boolean; onPicker?: (p: PickerName) => void } = {}) {
  const { t } = useTranslation()
  // Handy: kurzer Platzhalter und ➤ statt SENDEN — sonst bleibt fürs Tippen kaum Platz.
  const schmal = useMedien('(max-width: 600px)')
  const navigate = useNavigate()
  const location = useLocation()
  // Der angefangene Text gehört zur Session und übersteht Neuladen und den
  // Wechsel Chat ↔ Raum (dort ist es ein anderes Eingabefeld): lib/chat/merken.ts.
  const activeKey = useChat((st) => st.activeKey)
  const sessionId = useChat((st) => st.active()?.sessionId ?? null)
  const [text, setText] = useState(() => entwurfLesen(sessionId))
  // Andere Unterhaltung: deren Entwurf zeigen. Beim Zeichnen statt in einem
  // Effekt, damit nie der alte Text unter der neuen Session gespeichert wird.
  // Bekommt DIESELBE Unterhaltung nur ihre ID (erste Antwort eines neuen Chats),
  // bleibt stehen, was man inzwischen getippt hat.
  const [ort, setOrt] = useState({ key: activeKey, sid: sessionId })
  if (ort.key !== activeKey || ort.sid !== sessionId) {
    setOrt({ key: activeKey, sid: sessionId })
    if (ort.key !== activeKey) setText(entwurfLesen(sessionId))
  }
  const gespeichert = useRef(ort)
  useEffect(() => {
    const vorher = gespeichert.current
    // Mit der ID zieht der Entwurf um: unter „neu“ fände ihn sonst der nächste neue Chat.
    if (vorher.key === activeKey && vorher.sid !== sessionId) entwurfMerken(vorher.sid, '')
    gespeichert.current = { key: activeKey, sid: sessionId }
    entwurfMerken(sessionId, text)
  }, [text, activeKey, sessionId])
  const [picker, setPicker] = useState<PickerName | null>(null)
  const [dragging, setDragging] = useState(false)
  // Spracheingabe: Diktat läuft (Sekunden) bzw. der Rest kommt noch nach.
  const [rec, setRec] = useState<{ state: 'idle' | 'recording' | 'working'; secs: number }>({
    state: 'idle',
    secs: 0,
  })
  const [micError, setMicError] = useState('')
  const dictation = useRef<Dictation | null>(null)
  // Eingabetext vor dem Diktat — das Gesprochene wird dahinter geschrieben.
  const base = useRef('')
  const input = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const providers = useProviders()
  const folders = useFolders()
  // Einzelne Felder statt der ganzen Unterhaltung: die ändert sich beim Streamen
  // bei jedem Bild, das Eingabefeld müsste sonst jedes Mal mitzeichnen.
  const {
    pending = [],
    addPending,
    removePending,
    send,
    stop,
    removeQueued,
    focusTick,
    zumEnde,
  } = useChat(
    useShallow((st) => ({
      pending: st.active()?.pending,
      addPending: st.addPending,
      removePending: st.removePending,
      send: st.send,
      stop: st.stop,
      removeQueued: st.removeQueued,
      focusTick: st.focusTick,
      zumEnde: st.zumEnde,
    })),
  )
  const queue = useChat((st) => st.active()?.queue)
  // Arbeitet die Firma in diesem Chat, kann eine Nachricht auch an sie gehen (Einwurf).
  const arbeitet = useArbeitenderAuftrag(sessionId)
  const [anFirmaWahl, setAnFirma] = useState(false)
  const anFirma = anFirmaWahl && !!arbeitet
  const einwurf = useEinwurf()
  const busy = useChat((st) => !!st.active()?.busy)
  // Im Nachlauf ist der Zug fertig, die Aufgabe wartet aber noch auf ihren Hintergrund.
  const nachlauf = useChat((st) => !!st.active()?.nachlauf)
  const laeuft = busy || nachlauf
  const background = useChat((st) => st.active()?.background ?? 0)
  const awaitingReport = useChat((st) => st.active()?.awaitingReport)
  const reportStatus = useChat((st) => st.active()?.reportStatus)
  const syncError = useChat((st) => st.active()?.syncError)
  const assistant = useSettings((st) => st.boot.assistant)
  // Im Raum: „Sprich mit Chanti …“, ist dafür kein Platz (320 px, langer Name), die
  // kurze Fassung. Gemessen, weil text-overflow am Platzhalter einer textarea nicht wirkt.
  const sprich = t('Sprich mit {name} …', { name: assistant })
  const [sprichPasst, setSprichPasst] = useState(true)
  useLayoutEffect(() => {
    const el = input.current
    if (!raum || !el) return
    const messen = () => {
      const ctx = document.createElement('canvas').getContext('2d')
      if (!ctx) return
      const ph = getComputedStyle(el, '::placeholder')
      const st = getComputedStyle(el)
      ctx.font = `${ph.fontWeight} ${ph.fontSize} ${ph.fontFamily}`
      const sperr = (parseFloat(ph.letterSpacing) || 0) * sprich.length
      const platz = el.clientWidth - parseFloat(st.paddingLeft) - parseFloat(st.paddingRight)
      setSprichPasst(ctx.measureText(sprich).width + sperr <= platz)
    }
    messen()
    void document.fonts?.ready.then(messen) // die Schrift lädt evtl. erst nach
    const ro = new ResizeObserver(messen)
    ro.observe(el)
    return () => ro.disconnect()
  }, [raum, sprich])

  // Höhe mitwachsen lassen — höchstens einmal pro Bild. Die Folge "height=auto
  // schreiben → scrollHeight lesen" erzwingt ein Neu-Layout der ganzen Seite;
  // bei jedem Tastendruck war das spürbarer Tipp-Lag.
  const frame = useRef(0)
  const autosize = useCallback(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`
  }, [])
  useEffect(() => {
    if (frame.current) return
    frame.current = requestAnimationFrame(() => {
      frame.current = 0
      autosize()
    })
  }, [text, autosize])

  useEffect(() => {
    if (focusTick) input.current?.focus()
  }, [focusTick])

  const addFiles = useCallback(
    (files: File[]) => {
      if (!activeKey) return
      for (const f of files)
        upload(f).then(
          (a) => addPending(a, activeKey),
          (e: Error) => alert(t(e.message)),
        )
    },
    [activeKey, addPending, t],
  )

  // Ziehen & Ablegen überall im Fenster.
  useEffect(() => {
    const over = (e: DragEvent) => {
      e.preventDefault()
      setDragging(true)
    }
    const leave = (e: DragEvent) => {
      if (e.relatedTarget === null) setDragging(false)
    }
    const drop = (e: DragEvent) => {
      e.preventDefault()
      setDragging(false)
      addFiles([...(e.dataTransfer?.files ?? [])])
    }
    addEventListener('dragover', over)
    addEventListener('dragleave', leave)
    addEventListener('drop', drop)
    return () => {
      removeEventListener('dragover', over)
      removeEventListener('dragleave', leave)
      removeEventListener('drop', drop)
    }
  }, [addFiles])

  // Das Gesprochene erscheint schon während des Sprechens im Eingabefeld,
  // hinter dem, was vorher drinstand. Gesendet wird nicht — man soll noch
  // korrigieren können.
  const withSpoken = (spoken: string) => {
    const before = base.current
    if (!spoken) return before
    return before.trim() ? `${before.replace(/\s+$/, '')} ${spoken}` : spoken
  }
  const showSpoken = (spoken: string) => {
    setText(withSpoken(spoken))
    requestAnimationFrame(() => {
      const el = input.current
      if (el) el.scrollTop = el.scrollHeight
    })
  }

  const showMicError = (msg: string) => {
    setMicError(msg)
    setTimeout(() => setMicError((m) => (m === msg ? '' : m)), 6000)
  }

  const toggleMic = async () => {
    if (rec.state === 'working') return
    if (rec.state === 'recording' && dictation.current) {
      const d = dictation.current
      dictation.current = null
      setRec({ state: 'working', secs: 0 })
      showSpoken(await d.stop())
      setRec({ state: 'idle', secs: 0 })
      requestAnimationFrame(() => input.current?.focus())
      return
    }
    base.current = text
    try {
      dictation.current = await startDictation({
        onText: showSpoken,
        onError: (msg) => {
          dictation.current = null
          setRec({ state: 'idle', secs: 0 })
          showMicError(trServer(msg))
        },
      })
      setRec({ state: 'recording', secs: 0 })
    } catch (e) {
      const name = (e as Error).name
      showMicError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? t(
              'Kein Zugriff aufs Mikrofon — bitte in den System- bzw. Browser-Einstellungen erlauben.',
            )
          : t('Mikrofon nicht verfügbar.'),
      )
    }
  }
  const cancelMic = () => {
    dictation.current?.cancel()
    dictation.current = null
    setText(base.current)
    setRec({ state: 'idle', secs: 0 })
  }

  // Sekunden zählen; kurz vor dem 10-Minuten-Limit der Live-API von selbst
  // beenden.
  useEffect(() => {
    if (rec.state !== 'recording') return
    const id = setInterval(() => setRec((r) => ({ ...r, secs: r.secs + 1 })), 1000)
    return () => clearInterval(id)
  }, [rec.state])
  const toggleRef = useRef(toggleMic)
  const cancelRef = useRef(cancelMic)
  useEffect(() => {
    toggleRef.current = toggleMic
    cancelRef.current = cancelMic
  })
  useEffect(() => {
    if (rec.state === 'recording' && rec.secs >= 570) void toggleRef.current()
  }, [rec.state, rec.secs])
  // Esc verwirft ein laufendes Diktat (das Eingabefeld ist wie vorher);
  // beim Verlassen ebenso.
  useEffect(() => {
    if (rec.state !== 'recording') return
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelRef.current()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [rec.state])
  useEffect(() => () => dictation.current?.cancel(), [])

  /** jetzt: Cody unterbrechen und die Nachricht sofort bearbeiten lassen (Strg+Enter).
   *  hinten: erst nach der laufenden Aufgabe (Alt+Enter, ⏳). */
  const submit = (art?: 'jetzt' | 'hinten') => {
    const msg = text.trim()
    if (!msg && !pending.length) return
    if (location.pathname !== '/chat') navigate('/chat')
    // Wer etwas abschickt, will sehen, was daraus wird: ans Ende, auch von weiter oben.
    zumEnde()
    if (anFirma && arbeitet && msg && !msg.startsWith('/')) {
      setText('')
      requestAnimationFrame(autosize)
      // Klappt es nicht (Auftrag gerade fertig geworden), bleibt der Text stehen.
      einwurf(arbeitet.id, msg).catch((e: Error) => {
        setText(msg)
        setMicError(e.message)
      })
      return
    }
    setText('')
    requestAnimationFrame(autosize)
    if (msg.startsWith('/') && !pending.length) {
      runCommand(msg, {
        providers: providers.data ?? [],
        folders: folders.data ?? [],
        navigate,
        openPicker: onPicker ?? setPicker,
      })
      return
    }
    void send(msg, { jetzt: art === 'jetzt', hinten: art === 'hinten' })
  }

  return (
    <div className={`${s.composer} ${raum ? s.imRaum : ''}`}>
      {(background > 0 || awaitingReport || reportStatus || nachlauf || syncError) && (
        <div className={s.queue} role="status">
          {background > 0 ? (
            <div>{t('Hintergrundaufgaben: {n}', { n: background })}</div>
          ) : (
            (awaitingReport || nachlauf) && <div>{t('Warte auf Abschlussbericht …')}</div>
          )}
          {reportStatus === 'blocked' && (
            <div>{t('Blockiert: Mindestens eine Schreibfreigabe wurde abgelehnt.')}</div>
          )}
          {reportStatus === 'missing' && (
            <div>{t('Keine Abschlussmeldung erhalten. Bitte prüfe den Aufgabenstatus.')}</div>
          )}
          {syncError && <div>{t('Verlauf nicht aktuell. Neuer Versuch automatisch.')}</div>}
        </div>
      )}
      {!!queue?.length && (
        <div className={s.queue}>
          ⏳ <b>{queue.length}</b>{' '}
          {t('in Warteschlange — läuft automatisch nach der aktuellen Aufgabe (gleiche Session):')}
          {queue.map((m, i) => (
            <div key={i} className={s.qitem}>
              <span>{m.text.slice(0, 90) || t('(Bild)')}</span>
              <button type="button" className={s.qx} onClick={() => removeQueued(i)}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      {!raum && <Pickers open={picker} setOpen={setPicker} />}
      {arbeitet && <EinwurfWahl auftrag={arbeitet} anFirma={anFirma} setAnFirma={setAnFirma} />}
      {!!pending.length && (
        <div className={s.thumbs}>
          {pending.map((p, i) => (
            <div key={p.path} className={s.th}>
              {isImage(p.url) ? (
                <img src={p.url} alt="" />
              ) : (
                <span className={s.doc} title={p.name}>
                  📄 {p.name || fileExt(p.url)}
                </span>
              )}
              <button type="button" className={s.x} onClick={() => removePending(i)}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
      {micError && <div className={s.micError}>⚠ {micError}</div>}
      <div className={s.row}>
        {busy && (
          <button type="button" className={s.stop} title={t('Cody stoppen')} onClick={stop}>
            {raum ? '■' : '⏹ STOP'}
          </button>
        )}
        <button
          type="button"
          className={s.attach}
          title={t('Datei anhängen')}
          onClick={() => file.current?.click()}
        >
          ⧉
        </button>
        {canDictate() && (
          <button
            type="button"
            className={`${s.attach} ${rec.state === 'recording' ? s.recording : ''}`}
            title={
              rec.state === 'recording'
                ? t('Diktat beenden (Enter) · Esc = verwerfen')
                : t('Spracheingabe — klicken und sprechen, der Text erscheint gleich im Feld')
            }
            onClick={() => void toggleMic()}
          >
            {rec.state === 'working'
              ? '⏳'
              : rec.state === 'recording'
                ? `⏺ ${Math.floor(rec.secs / 60)}:${String(rec.secs % 60).padStart(2, '0')}`
                : '🎤'}
          </button>
        )}
        <textarea
          ref={input}
          className={s.input}
          rows={1}
          value={text}
          readOnly={rec.state !== 'idle'}
          placeholder={
            raum
              ? sprichPasst
                ? sprich
                : t('Sag etwas …')
              : schmal
                ? t('> Nachricht …')
                : t('> Nachricht eingeben... (Dateien: einfügen / ziehen / ⧉)')
          }
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            // Im Raum klingt jeder Anschlag leise mit (lib/klang.ts, ⚙ → Aussehen).
            if (
              raum &&
              !e.repeat &&
              (e.key.length === 1 || /^(Enter|Backspace|Delete)$/.test(e.key))
            )
              tipp(e.key === ' ' || e.key === 'Enter')
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              // Während des Diktats beendet Enter nur das Diktat — gesendet
              // wird erst mit dem nächsten Enter, nach einem Blick auf den Text.
              if (rec.state === 'recording') void toggleMic()
              else if (rec.state === 'idle')
                submit(e.altKey ? 'hinten' : busy && (e.ctrlKey || e.metaKey) ? 'jetzt' : undefined)
            }
          }}
          onPaste={(e) => {
            const dateien = [...e.clipboardData.items]
              .filter((it) => it.kind === 'file')
              .map((it) => it.getAsFile())
              .filter((f): f is File => !!f)
            if (dateien.length) {
              e.preventDefault()
              addFiles(dateien)
              return
            }
          }}
        />
        {laeuft && (
          <button
            type="button"
            className={s.attach}
            title={t(
              'Hinten anstellen (Alt+Enter): kommt erst dran, wenn die aktuelle Aufgabe ganz fertig ist.',
            )}
            aria-label={t('Hinten anstellen')}
            onClick={() => submit('hinten')}
          >
            ⏳
          </button>
        )}
        <button
          type="button"
          className={s.send}
          title={
            busy
              ? t(
                  'Geht SOFORT an den laufenden Cody (Steering) — er bezieht es in die aktuelle Arbeit ein. Strg+Enter bricht seinen Schritt ab und er antwortet gleich darauf.',
                )
              : undefined
          }
          onClick={() => submit()}
          aria-label={raum || schmal ? (busy ? t('Einwerfen') : t('Senden')) : undefined}
        >
          {raum || schmal ? '➤' : busy ? t('➤ EINWERFEN') : t('SENDEN')}
        </button>
      </div>
      {!raum && (
        <div className={s.hint}>
          {busy
            ? t(
                'ENTER = einwerfen · ALT+ENTER = hinten anstellen · STRG+ENTER = unterbrechen und senden · SHIFT+ENTER = neue Zeile ·',
              )
            : t(
                'ENTER = senden · SHIFT+ENTER = neue Zeile · 📂 Ordner · 🛡 Modus · 🧠 Modell ·',
              )}{' '}
          <code>/help</code> {t('= Befehle')}
        </div>
      )}
      <input
        ref={file}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          addFiles([...(e.target.files ?? [])])
          e.target.value = ''
        }}
      />
      {dragging && <div className={s.dropmask}>{t('⌬ DATEI HIER ABLEGEN ⌬')}</div>}
    </div>
  )
}
