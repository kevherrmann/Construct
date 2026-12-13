import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ungelesen, useAuftrag, useAuftraege } from '@/api/team'
import { useSessionOeffnen } from '@/hooks/useSessionOeffnen'
import type { Conv } from '@/stores/chat'
import { useBlasenGroesse, useBlasenHoehe, useBlasenOrt } from './blasenOrt'
import type { Lage, Phase } from './lage'
import { Sprechblase } from './Sprechblase'
import type { Ansicht } from './stationen'
import type { TeamBlase } from './useTeamBlase'
import type { BueroStand } from './useBuero'

// Statuszeile der Sprechblase; {d} = Datei, Befehl, Suchbegriff …
const PHASE_TEXT: Record<Phase, string> = {
  ruht: '',
  denkt: 'denkt nach …',
  liest: 'liest {d}',
  sucht: 'sucht {d}',
  schreibt: 'schreibt {d}',
  terminal: 'führt aus: {d}',
  recherchiert: 'recherchiert {d}',
  delegiert: 'gibt ab: {d}',
  werkzeug: 'benutzt {d}',
  antwortet: 'antwortet …',
  wartet: 'wartet auf einen Hintergrundjob',
}

export function useRaumAntwort({
  assistant,
  conv,
  lage,
  team,
  buero,
  amWerk,
  besucht,
  holoAmWerk,
  kompakt,
  setAnsicht,
}: {
  assistant: string
  conv: Conv | undefined
  lage: Lage
  team: TeamBlase | null
  buero: BueroStand | null
  amWerk: boolean
  besucht: boolean
  holoAmWerk: boolean
  kompakt: boolean
  setAnsicht: (ansicht: Ansicht) => void
}) {
  const { t } = useTranslation()
  const teamSpricht = !!team && !lage.live
  const teamAmWerk = teamSpricht && team.slug === buero?.werk
  // Deine wievielte Frage in dieser Session (Schlüssel der Sprechblase, siehe unten).
  const fragen = conv ? conv.history.filter((i) => i.kind === 'user').length : 0
  // Meldungen der Firma trägt die Chefin in ihrer Blase vor, sobald gerade niemand
  // anderes spricht: eine Rückfrage („Antworten“ öffnet den Auftrag) oder das
  // Ergebnis eines fertigen Auftrags, den du noch nicht angesehen hast. Jede nur, bis
  // du dem Assistenten die nächste Nachricht schreibst: dann gehört die Blase wieder
  // eurem Gespräch (das Schild am Büro und der Chat zeigen es weiter).
  const auftraege = useAuftraege()
  const sessionOeffnen = useSessionOeffnen()
  const wartet = buero ? auftraege.data?.find((a) => a.status === 'wartet_auf_kevin') : undefined
  const fertigNeu = buero
    ? auftraege.data?.find((a) => a.status === 'fertig' && ungelesen(a) > 0)
    : undefined
  const meldungKey = wartet?.eskalation
    ? `frage:${wartet.id}:${wartet.eskalation.seit}`
    : fertigNeu
      ? `fertig:${fertigNeu.id}`
      : null
  const [meldung, setMeldung] = useState<{ key: string; fragen: number } | null>(null)
  if (meldungKey && meldung?.key !== meldungKey) setMeldung({ key: meldungKey, fragen })
  const meldungGilt = !!meldungKey && meldung?.key === meldungKey && meldung.fragen === fragen
  const frei = !teamSpricht && !lage.live && meldungGilt
  const rueckfrage = frei && wartet?.eskalation ? wartet : null
  const abschlussId = frei && !rueckfrage && fertigNeu ? fertigNeu.id : null
  const abschlussDetail = useAuftrag(abschlussId).data
  const abschluss =
    abschlussId && abschlussDetail?.ticket.ergebnis
      ? {
          id: abschlussId,
          session: fertigNeu?.session ?? '',
          titel: abschlussDetail.ticket.titel,
          text: abschlussDetail.ticket.ergebnis,
        }
      : null
  const status = lage.phase === 'ruht' ? '' : t(PHASE_TEXT[lage.phase], { d: lage.detail })

  // Sprechblase: Klick auf die Figur blendet sie aus und ein. Zugemacht gilt
  // nur für diese Antwort — kommt eine neue, geht sie von selbst wieder auf.
  // Schlüssel = deine wievielte Frage: bleibt stehen, wenn der Lauf endet
  // und die Antwort in den Verlauf wandert.
  const blasenLage = teamSpricht
    ? team.lage
    : rueckfrage?.eskalation
      ? {
          ...lage,
          md: `**${rueckfrage.titel}**\n\n${rueckfrage.eskalation.frage || rueckfrage.eskalation.grund}`,
        }
      : abschluss
        ? { ...lage, md: `**${abschluss.titel}**\n\n${abschluss.text}` }
        : lage
  const blasenStatus = teamSpricht
    ? blasenLage.phase === 'ruht'
      ? ''
      : t(PHASE_TEXT[blasenLage.phase], { d: blasenLage.detail })
    : rueckfrage
      ? `⏸ ${t('wartet auf dich')}`
      : abschluss
        ? `✓ ${t('Auftrag abgeschlossen')}`
        : status
  const antwortKey = teamSpricht
    ? `team:${team.run}`
    : (rueckfrage || abschluss) && meldungKey
      ? meldungKey
      : `${conv?.key ?? ''}:${fragen}`
  const [zuFuer, setZuFuer] = useState<string | null>(null)
  const blaseZu = zuFuer === antwortKey
  const hatBlase = !!(blasenLage.md || blasenStatus)
  const blaseUmschalten = () => setZuFuer(blaseZu ? null : antwortKey)
  const [blasenOrt, setBlasenOrt] = useBlasenOrt()
  const [blasenGroesse, setBlasenGroesse] = useBlasenGroesse()
  const [blasenHoehe, setBlasenHoehe] = useBlasenHoehe()

  // Steht die Chefin gerade am Tisch eines Mitarbeiters, ist das Podest leer: eine
  // Blase dort zeigte ins Nichts. Sie wartet, bis wieder jemand an ihrem Platz steht.
  const rechts = teamSpricht ? teamAmWerk : amWerk
  const ohneSprecher = besucht && !rechts
  const blase =
    hatBlase && !blaseZu && !ohneSprecher ? (
      <Sprechblase
        key={antwortKey}
        name={teamSpricht && team.slug !== 'chef' ? team.name : assistant}
        farbe={teamSpricht && team.slug !== 'chef' ? team.farbe : undefined}
        status={blasenStatus}
        md={blasenLage.md}
        live={blasenLage.live}
        rechts={rechts}
        team={teamAmWerk}
        eng={holoAmWerk && !rechts}
        unten={kompakt}
        knopf={
          rueckfrage ? `↩ ${t('Antworten')}` : abschluss ? `☰ ${t('Im Chat zeigen')}` : undefined
        }
        ort={kompakt ? null : blasenOrt}
        onOrt={kompakt ? undefined : setBlasenOrt}
        groesse={kompakt ? null : blasenGroesse}
        onGroesse={kompakt ? undefined : setBlasenGroesse}
        hoehe={kompakt ? (blasenHoehe?.h ?? null) : null}
        onHoehe={kompakt ? (h) => setBlasenHoehe(h === null ? null : { h }) : undefined}
        onVerlauf={() => {
          // Die Firma schreibt im Chat, aus dem ihr Auftrag stammt: dorthin. Die
          // Rückfrage beantwortest du dort, im Feld unter ihrer Nachricht.
          const sid = rueckfrage?.session || abschluss?.session || (teamSpricht ? team.session : '')
          if (sid && sid !== conv?.sessionId) sessionOeffnen(sid)
          setAnsicht('protokoll')
        }}
        onZu={blaseUmschalten}
      />
    ) : null
  return {
    status,
    wartet,
    blase,
    blaseZu,
    blaseUmschalten,
    zeigePunkte: hatBlase && blaseZu && !ohneSprecher,
    rechts,
    live: blasenLage.live,
  }
}
