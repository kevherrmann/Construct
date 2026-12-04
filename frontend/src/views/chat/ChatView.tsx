import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router'
import { useSessions, type SessionInfo } from '@/api/chat'
import { ChatItemView } from '@/components/chat/Message'
import { useFirmaImChat } from '@/components/firma/FirmaImChat'
import { useWiederkehr } from '@/hooks/useLetzteSession'
import { folgenAnfang, nachHoch, nachScroll, nachSprung, type Folgen } from '@/lib/chat/folgen'
import { mitFirmaGeteilt } from '@/lib/chat/verlauf'
import { useChat } from '@/stores/chat'
import { Start } from './Start'
import s from './ChatView.module.css'

// Hauptbereich: Verlauf der aktiven Unterhaltung plus der laufende Lauf.
export function ChatView() {
  const conv = useChat((st) => st.active())
  const pollTail = useChat((st) => st.pollTail)
  const openSession = useChat((st) => st.openSession)
  const sessions = useSessions()
  const [params, setParams] = useSearchParams()
  const end = useRef<HTMLDivElement>(null)
  const { t } = useTranslation()

  // Team-Modus: was die Firma in dieser Session schreibt, steht zwischen den eigenen
  // Nachrichten, nach Zeit einsortiert — ein Gruppenchat statt einer eigenen Ansicht.
  const firma = useFirmaImChat(conv?.sessionId)
  let fi = 0

  // Eine geladene Antwort fasst mehrere Nachrichten zusammen (lib/chat/verlauf.ts).
  // Hat die Firma mittendrin geschrieben, wird sie dort geteilt: die Zeile steht
  // dann wie früher zwischen den beiden Teilen und nicht dahinter.
  const firmenzeiten = firma.zeilen.map((z) => z.ts).join(',')
  const verlauf = useMemo(
    () =>
      mitFirmaGeteilt(
        conv?.history ?? [],
        firmenzeiten
          ? firmenzeiten
              .split(',')
              .map(Number)
              .sort((a, b) => a - b)
          : [],
      ),
    [conv?.history, firmenzeiten],
  )
  const items = conv ? [...verlauf, ...(conv.run?.items ?? [])] : []

  // Neue, noch leere Session: Begrüßung statt einer leeren Fläche mit Hinweiszeile.
  const leer =
    !!conv &&
    !conv.sessionId &&
    !conv.run &&
    conv.history.every((i) => i.kind === 'note') &&
    !firma.zeilen.length
  // Nach dem Neuladen kommt gleich die Session von vorhin (useLetzteSession):
  // bis dahin nicht kurz die Begrüßung zeigen.
  const kommtWieder = useWiederkehr((st) => st.stehtAus)

  // /chat?…&msg=<uuid> (von einer Karte des Ticket-Boards): zu dieser Nachricht springen.
  const anker = useRef<string | null>(null)

  // Dem Ende folgen, solange man unten ist (die Regel: lib/chat/folgen.ts).
  // Der Zustand liegt in einem Ref, weil ihn die Scroll-Ereignisse ändern und das
  // Layout ihn liest; nur ob der Knopf „zum Ende“ zu sehen ist, ist React-Zustand.
  const folgen = useRef<Folgen>(folgenAnfang())
  const [abgehaengt, setAbgehaengt] = useState(false)
  const setze = useCallback((z: Folgen) => {
    const vorher = folgen.current
    folgen.current = z
    if (z.folgt === vorher.folgt) return
    setAbgehaengt(!z.folgt)
    // Die weiche Fahrt zum Ende, die gerade noch läuft, anhalten: sie liefe
    // sonst zu Ende und nähme den Nutzer wieder mit (gemessen: ein Raster am
    // Mausrad während des Streamens endete wieder unten). Ein Sprung an die
    // Stelle, an der man schon ist, bewegt nichts, bricht die Fahrt aber ab.
    const scroller = end.current?.closest('[data-scroll]')
    if (!z.folgt && scroller) scroller.scrollTo({ top: scroller.scrollTop, behavior: 'instant' })
  }, [])
  const zumEnde = () => {
    const scroller = end.current?.closest('[data-scroll]')
    setze(nachSprung(folgen.current))
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }

  // Neues ins Bild holen — aber nur, wenn wirklich etwas dazukam (neue
  // Blase, wachsender Text, andere Unterhaltung). Jedes andere Neuzeichnen
  // würde sonst beim Hochscrollen wieder nach unten reißen.
  const last = items[items.length - 1]
  const lastBlock = last?.kind === 'bot' ? last.blocks[last.blocks.length - 1] : undefined
  const laenge =
    lastBlock?.t === 'text'
      ? lastBlock.text.length
      : lastBlock?.t === 'schritte'
        ? lastBlock.schritte.length
        : 0
  const growth = last?.kind === 'bot' ? `${last.blocks.length}:${laenge}:${last.thinking}` : ''
  const signature = `${conv?.key}:${items.length}:${growth}:${firma.zeilen.length}`
  // Eine andere Unterhaltung oder eine eigene Nachricht: immer ans Ende, auch
  // wenn man vorher hochgescrollt war. Sonst nur, wer unten ist.
  const endeTick = useChat((st) => st.endeTick)
  const sprung = `${conv?.key}:${endeTick}`
  const letzterSprung = useRef('')
  useLayoutEffect(() => {
    if (letzterSprung.current !== sprung) {
      letzterSprung.current = sprung
      setze(nachSprung(folgen.current))
    }
    if (!folgen.current.folgt) return
    const scroller = end.current?.closest('[data-scroll]')
    if (scroller) scroller.scrollTop = scroller.scrollHeight
  }, [signature, sprung, setze])

  // Wer scrollt, bestimmt, ob die Ansicht weiter folgt. Dazu: Bilder in Antworten
  // laden erst nach dem Hinscrollen und schieben das Ende dann wieder aus dem
  // Bild. Wer unten war, bleibt unten. "Unten" richtet sich nach dem, was der
  // Nutzer tut: die Ansicht scrollt weich, und während der Animation sähe jede
  // Messung so aus, als stünde man mittendrin.
  //
  // `leer`: solange die Begrüßung steht, gibt es das Ende-Element nicht, und
  // ohne es fände sich der Scroll-Container nicht. Früher blieben die Lauscher
  // dann für den ganzen ersten Chat aus.
  useEffect(() => {
    const scroller = end.current?.closest<HTMLElement>('[data-scroll]')
    if (!scroller) return
    const lage = () => ({
      top: scroller.scrollTop,
      rest: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
    })
    folgen.current = { ...folgen.current, top: scroller.scrollTop }
    // Hand am Scrollbalken (rechts neben dem Inhalt): bis die Maustaste loslässt.
    let zieht = false
    const onMouseDown = (e: MouseEvent) => {
      zieht = e.target === scroller && e.offsetX >= scroller.clientWidth
    }
    // Das Loslassen meldet der Browser am Scrollbalken nicht verlässlich: die
    // nächste Mausbewegung ohne gedrückte Taste gilt auch.
    const los = (e: MouseEvent) => {
      if (zieht && (e.type === 'mouseup' || !e.buttons)) zieht = false
    }
    const onScroll = () => setze(nachScroll(folgen.current, lage(), zieht))
    const hoch = () => setze(nachHoch(folgen.current, lage()))
    const onWheel = (e: WheelEvent) => {
      if (e.deltaY < 0) hoch()
    }
    // Wischen: der Finger geht nach unten, der Inhalt mit ihm, man liest also
    // weiter oben. Die andere Richtung (und ein Tippen, das leicht verrutscht)
    // hängt nicht ab. Beides abhören: sobald der Browser das Wischen als Scrollen
    // übernimmt, kommen je nach Browser nur noch die einen oder die anderen
    // Ereignisse (gemessen in Chrome: zwei pointermove, kein touchmove).
    let fingerY: number | null = null
    const fingerAuf = (y: number | undefined) => {
      fingerY = y ?? null
    }
    const fingerZieht = (y: number | undefined) => {
      if (fingerY != null && y != null && y - fingerY > 8) hoch()
    }
    const onTouchStart = (e: TouchEvent) => fingerAuf(e.touches[0]?.clientY)
    const onTouchMove = (e: TouchEvent) => fingerZieht(e.touches[0]?.clientY)
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') fingerAuf(e.clientY)
    }
    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') fingerZieht(e.clientY)
    }
    const onKey = (e: KeyboardEvent) => {
      // Pfeil hoch in einem Eingabefeld (Formular in einer Antwort) bewegt den Cursor.
      const ziel = e.target as HTMLElement
      if (ziel.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ziel.tagName)) return
      if (['PageUp', 'ArrowUp', 'Home'].includes(e.key)) hoch()
    }
    // Auch ein Sprung zu einer Nachricht (Ticket-Board) heißt: nicht wieder nach unten ziehen.
    const sprungHoch = () => setze({ ...folgen.current, folgt: false })
    scroller.addEventListener('construct:hoch', sprungHoch)
    const onLoad = (e: Event) => {
      if (folgen.current.folgt && (e.target as HTMLElement).tagName === 'IMG' && lage().rest > 0)
        scroller.scrollTop = scroller.scrollHeight
    }
    scroller.addEventListener('scroll', onScroll, { passive: true })
    scroller.addEventListener('mousedown', onMouseDown)
    window.addEventListener('mouseup', los, true)
    window.addEventListener('mousemove', los, { passive: true })
    scroller.addEventListener('wheel', onWheel, { passive: true })
    scroller.addEventListener('touchstart', onTouchStart, { passive: true })
    scroller.addEventListener('touchmove', onTouchMove, { passive: true })
    scroller.addEventListener('pointerdown', onPointerDown, { passive: true })
    scroller.addEventListener('pointermove', onPointerMove, { passive: true })
    scroller.addEventListener('keydown', onKey)
    scroller.addEventListener('load', onLoad, true)
    return () => {
      scroller.removeEventListener('scroll', onScroll)
      scroller.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('mouseup', los, true)
      window.removeEventListener('mousemove', los)
      scroller.removeEventListener('wheel', onWheel)
      scroller.removeEventListener('touchstart', onTouchStart)
      scroller.removeEventListener('touchmove', onTouchMove)
      scroller.removeEventListener('pointerdown', onPointerDown)
      scroller.removeEventListener('pointermove', onPointerMove)
      scroller.removeEventListener('keydown', onKey)
      scroller.removeEventListener('load', onLoad, true)
      scroller.removeEventListener('construct:hoch', sprungHoch)
    }
  }, [leer, setze])

  useEffect(() => {
    const id = setInterval(() => void pollTail(), 3000)
    const vis = () => {
      if (!document.hidden) void pollTail()
    }
    document.addEventListener('visibilitychange', vis)
    return () => {
      clearInterval(id)
      document.removeEventListener('visibilitychange', vis)
    }
  }, [pollTail])

  // /chat?session=<id>&project=…&cwd=… öffnet eine Session direkt (Tagebuch
  // im Kalender). Steht sie (noch) nicht in der Liste — gerade im Terminal
  // begonnen oder unter /tmp, das die Liste ausblendet —, reichen Projekt und
  // Ordner aus dem Link, wie früher. Der Ordner des Tages gewinnt: dort wurde
  // an dem Tag gearbeitet.
  const wanted = params.get('session')
  const msg = params.get('msg')
  useEffect(() => {
    if (!wanted || !sessions.data) return
    if (msg) anker.current = msg
    const listed = sessions.data.sessions.find((x) => x.id === wanted)
    const project = params.get('project') ?? listed?.project
    const cwd = params.get('cwd') || listed?.cwd || ''
    if (project) {
      const s: SessionInfo = listed
        ? { ...listed, cwd }
        : {
            id: wanted,
            project,
            cwd,
            title: '',
            renamed: false,
            mtime: 0,
            archived: false,
            agent: '',
          }
      void openSession(s, sessions.data.running[wanted])
    }
    setParams({}, { replace: true })
  }, [wanted, msg, params, sessions.data, openSession, setParams])

  useEffect(() => {
    const ziel = anker.current
    if (!ziel || !conv) return
    const el = [
      ...(end.current?.parentElement?.querySelectorAll<HTMLElement>('[data-uuid]') ?? []),
    ].find((x) => x.dataset.uuid === ziel)
    if (!el) return
    end.current?.closest('[data-scroll]')?.dispatchEvent(new Event('construct:hoch'))
    el.scrollIntoView({ block: 'center' })
    el.dataset.flash = '1'
    setTimeout(() => delete el.dataset.flash, 2000)
    anker.current = null
  }, [conv, items.length, wanted, msg])

  if (leer) return kommtWieder ? null : <Start />

  return (
    <div>
      {items.map((it) => {
        // Was die Firma vor dieser Nachricht geschrieben hat, kommt davor.
        const ts = 'ts' in it ? it.ts : undefined
        const vorher = []
        if (ts)
          while (fi < firma.zeilen.length && firma.zeilen[fi]!.ts < ts)
            vorher.push(firma.zeilen[fi++]!)
        return (
          <Fragment key={it.kind === 'bot' && it.stueck ? `${it.id}:${it.stueck}` : it.id}>
            {vorher.map((z) => (
              <Fragment key={z.key}>{z.node}</Fragment>
            ))}
            <ChatItemView item={it} busy={!!conv?.busy} />
          </Fragment>
        )
      })}
      {firma.zeilen.slice(fi).map((z) => (
        <Fragment key={z.key}>{z.node}</Fragment>
      ))}
      {firma.schluss}
      <div ref={end} />
      {/* Ohne eigene Höhe: der Knopf schwebt über dem unteren Rand und verschiebt nichts. */}
      <div className={s.unten}>
        {abgehaengt && (
          <button
            type="button"
            className={s.zumEnde}
            title={t('Zum Ende springen')}
            aria-label={t('Zum Ende springen')}
            onClick={zumEnde}
          >
            ↓
          </button>
        )}
      </div>
    </div>
  )
}
