import { useEffect, useMemo, useRef, useState } from 'react'
import type { Conv } from '@/stores/chat'
import { useSettings } from '@/stores/settings'
import { useHologramme } from './useHologramme'
import { useBuero } from './useBuero'
import { useChefZug, useTeamBlase } from './useTeamBlase'
import { zielPose, type Pose } from './pose'
import { CODY, eigeneFigur } from './figur'
import { aufstellung } from './hologrammeDaten'
import { lageAus, werkzeugStation } from './lage'
import { WERKBANK, type StationId } from './stationen'

/** Jede Pose bleibt mindestens so lange stehen — sonst zappelt die Figur,
 *  wenn Text und Werkzeuge im Sekundentakt wechseln. */
const POSE_MIN_MS = 1200
/** Kurzes Nachdenken zwischen zwei Werkzeugen holt die Figur nicht jedes Mal
 *  von der Werkbank zurück: erst wenn es so lange dauert, geht sie zum Podest. */
const WERKBANK_HALTEN_MS = 2500
/** So lange muss die Chefin nichts zu tun haben, bevor sie sich einen Stuhl holt:
 *  zwischen zwei ihrer Züge bleibt sie stehen, statt kurz zu sitzen. */
const LANGEWEILE_MS = 4000

function useRuhigePose(ziel: Pose): Pose {
  const [pose, setPose] = useState(ziel)
  const seit = useRef(0) // 0 = noch nie gewechselt, also sofort
  useEffect(() => {
    if (ziel === pose) return
    const halten = pose === 'arbeiten' && ziel === 'denken' ? WERKBANK_HALTEN_MS : 0
    // Aus dem Stuhl steht sie sofort auf, sobald sie etwas tut.
    const warten =
      pose === 'sitzen' ? 0 : Math.max(halten, POSE_MIN_MS - (Date.now() - seit.current))
    const id = setTimeout(() => {
      seit.current = Date.now()
      setPose(ziel)
    }, warten)
    return () => clearTimeout(id)
  }, [ziel, pose])
  return pose
}

/** Stuhl, der niemandem fehlt: Wartet sie auf einen Hintergrundjob und steht
 *  keiner an der Werkbank (oder es gibt gar kein Büro), steht er einfach da. */
const EIGENER_STUHL = '#eigener'

/** Auf wessen Stuhl die Chefin sitzt: `frei` = der Mitarbeiter, der gerade an der
 *  Werkbank steht, solange sie nichts zu tun hat, oder EIGENER_STUHL (sonst null).
 *  Sie setzt sich erst nach LANGEWEILE_MS und steht sofort auf, wenn sich das ändert. */
function useLangeweile(frei: string | null): string | null {
  const [stuhl, setStuhl] = useState<string | null>(null)
  // Auf dem eigenen bleibt sie sitzen, auch wenn inzwischen einer an der Werkbank steht.
  const bleibt = stuhl === EIGENER_STUHL && !!frei
  if (stuhl && stuhl !== frei && !bleibt) setStuhl(null)
  useEffect(() => {
    if (!frei || bleibt) return
    const id = setTimeout(() => setStuhl(frei), LANGEWEILE_MS)
    return () => clearTimeout(id)
  }, [frei, bleibt])
  return stuhl
}

export function useRaumFiguren(conv: Conv | undefined) {
  const lage = useMemo(
    () =>
      lageAus(
        conv ? [...conv.history, ...(conv.run?.items ?? [])] : [],
        !!conv?.busy,
        !!conv?.nachlauf,
      ),
    [conv],
  )
  const figurDateien = useSettings((st) => st.boot.figur)
  const figur = useMemo(() => eigeneFigur(figurDateien) ?? CODY, [figurDateien])
  // Arbeitet die Chefin für die Firma (verteilt, prüft), während du nichts fragst,
  // folgt die Figur ihrem Zug. An die Werkbank geht sie dafür nicht.
  const chefZug = useChefZug()
  // Hat sie nichts zu tun, während ein Mitarbeiter an der Werkbank arbeitet, holt sie
  // sich seinen Stuhl ans Podest und dreht sich darin (Figuren ohne Sitzpose stehen).
  // Wartet sie auf einen Hintergrundjob, setzt sie sich auch: auf seinen Stuhl, wenn
  // einer an der Werkbank steht, sonst auf einen, der nirgends fehlt.
  const [langeweileStuhl, setLangeweileStuhl] = useState<string | null>(null)
  const stuhl = useLangeweile(langeweileStuhl)
  const pose = useRuhigePose(zielPose(lage, chefZug?.lage ?? null, !!stuhl))
  const amWerk = pose === 'arbeiten'
  // Team-Modus: das Büro hinten im Raum; null, wenn der Modus aus ist.
  const buero = useBuero(!amWerk)
  // (Wer an der Werkbank steht, weiß erst das Büro, das wiederum die Pose braucht:
  // darum über einen Zustand, angepasst beim Zeichnen.)
  const langweilig =
    !figur.posen.sitzen || buero?.besuch
      ? null
      : !lage.live && lage.phase === 'wartet'
        ? (buero?.werk ?? EIGENER_STUHL)
        : zielPose(lage, chefZug?.lage ?? null) === 'idle'
          ? (buero?.werk ?? null)
          : null
  if (langweilig !== langeweileStuhl) setLangeweileStuhl(langweilig)
  // Am Tisch fehlt der Stuhl, solange sie darauf sitzt.
  const stuhlWeg = pose === 'sitzen' && stuhl !== EIGENER_STUHL ? stuhl : null
  // Ist die Chefin am Tisch, ist das Podest leer. Beim Abschied blendet sie dort
  // schon wieder ein, während sie am Tisch verschwindet.
  const besucht = !!buero?.besuch && buero.besuch.phase !== 'zurueck'
  // Arbeitet die Firma und redest du gerade nicht mit dem Assistenten, gehört die
  // Sprechblase dem, der dort spricht (sonst wie immer deine letzte Antwort).
  const team = useTeamBlase(buero?.werk ?? null, chefZug)
  // Helfer des Assistenten (und der Chefin, wenn sie für die Firma arbeitet) stehen
  // als Hologramme neben der Figur und gehen an die Station ihres Werkzeugs.
  const convHelfer = conv?.run?.helfer
  const chefHelfer = chefZug?.helfer
  const helfer = useMemo(
    () => [...(convHelfer ?? []), ...(chefHelfer ?? [])],
    [convHelfer, chefHelfer],
  )
  const holos = useHologramme(helfer, conv?.key ?? '')
  const holoStellung = useMemo(
    () => aufstellung(holos, !amWerk && !buero?.werk),
    [holos, amWerk, buero?.werk],
  )
  // Tippt ein Hologramm am Platz der Figur an der Werkbank, rückt die Blase schmal
  // zwischen Podest und Werkbank, statt über ihm zu liegen.
  const holoAmWerk = [...holoStellung.values()].some(
    (st) => st.art === 'werkbank' && st.r === WERKBANK,
  )
  // Station, an der ein Helfer arbeitet: sie leuchtet und zeigt, was er tut.
  const helferAn = new Map<StationId, string>()
  for (const h of holos) {
    const st = h.phase === 'arbeitet' && h.platz >= 0 ? werkzeugStation(h.werkzeug) : null
    if (st && !helferAn.has(st)) helferAn.set(st, h.detail || h.beschreibung)
  }
  return {
    lage,
    figur,
    pose,
    amWerk,
    buero,
    stuhlWeg,
    besucht,
    team,
    holos,
    holoStellung,
    holoAmWerk,
    helferAn,
  }
}
