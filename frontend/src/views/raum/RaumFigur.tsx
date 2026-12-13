import { useState } from 'react'
import { POSEN, type Figur } from './figur'
import type { Pose } from './pose'
import { PoseVideo } from './PoseVideo'
import { platz } from './raumGeometrie'
import { FIGUR, PODEST_VIDEO, WERKBANK } from './stationen'
import s from './Raum.module.css'

export function RaumFigur({
  figur,
  pose,
  besucht,
  videoAn,
  live,
  assistant,
}: {
  figur: Figur
  pose: Pose
  besucht: boolean
  videoAn: boolean
  live: boolean
  assistant: string
}) {
  const amWerk = pose === 'arbeiten'
  // Das Standbild am Podest verschwindet erst, wenn das Video der Pose wirklich
  // läuft — spielt es nicht (Codec, Autoplay), bleibt die Figur einfach stehen.
  const [videoPose, setVideoPose] = useState<Pose | null>(null)
  const imVideo = videoAn && !amWerk && !besucht && videoPose === pose
  const videoMeldung = (p: Pose) => (laeuft: boolean) =>
    setVideoPose((v) => (laeuft ? p : v === p ? null : v))
  return (
    <>
      <div
        className={`${s.figur} ${live ? s.figurAktiv : ''} ${amWerk || besucht ? s.weg : ''} ${imVideo ? s.still : ''}`}
        role="img"
        aria-label={assistant}
        style={{
          left: `${FIGUR.x}%`,
          top: `${FIGUR.y - FIGUR.h}%`,
          height: `${FIGUR.h}%`,
        }}
      >
        {POSEN.map(
          (p) =>
            figur.posen[p] && (
              <img
                key={p}
                src={figur.posen[p]}
                alt=""
                draggable={false}
                className={`${p === pose ? s.poseAn : ''} ${p === 'sitzen' ? s.poseBreit : ''}`}
              />
            ),
        )}
      </div>
      {videoAn &&
        POSEN.map((p) => {
          const clip = figur.videos[p]
          return (
            clip && (
              <PoseVideo
                key={`${figur.name}-${p}`}
                clip={clip}
                ort={PODEST_VIDEO}
                an={pose === p && !besucht}
                onLaeuft={videoMeldung(p)}
              />
            )
          )
        })}
      <img
        className={`${s.ebene} ${s.amWerk} ${amWerk ? s.amWerkDa : ''}`}
        style={platz(WERKBANK)}
        src={figur.werkbank}
        alt=""
        draggable={false}
      />
      {videoAn && figur.videos.arbeiten && (
        <PoseVideo
          key={`${figur.name}-arbeiten`}
          clip={figur.videos.arbeiten}
          ort={WERKBANK}
          an={amWerk}
          onLaeuft={videoMeldung('arbeiten')}
        />
      )}
    </>
  )
}
