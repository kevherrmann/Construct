import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import s from './Druck.module.css'

// Eigener Chunk (lazy in DruckMain): three.js ist groß und wird nur hier gebraucht.
//
// Das Modell steht auf dem Druckbett des gewählten Druckers, mittig und mit
// der Unterseite auf der Platte. Wie forma-print es später wirklich legt
// (--orient), zeigt der Slicer; hier geht es ums Ansehen.

interface Props {
  url: string
  /** Bauraum in mm [x, y, z]; ohne = 256er-Bett. */
  bett?: number[] | null
  /** Größe laut Prüfung in mm. glTF rechnet in Metern; daran wird skaliert. */
  groesseMm?: number[] | null
  draht: boolean
}

const farbe = (name: string, sonst: string) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  return v || sonst
}

export default function Ansicht3D({ url, bett, groesseMm, draht }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const drahtRef = useRef(draht)
  const umschalten = useRef<(an: boolean) => void>(() => {})
  const [fehler, setFehler] = useState('')
  const { t } = useTranslation()

  useEffect(() => {
    const el = box.current
    if (!el) return
    const akzent = new THREE.Color(farbe('--green', '#00ff41'))
    const schwach = new THREE.Color(farbe('--green-faint', '#0d3d18'))

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    el.appendChild(renderer.domElement)

    const szene = new THREE.Scene()
    const kamera = new THREE.PerspectiveCamera(40, 1, 1, 5000)
    szene.add(new THREE.HemisphereLight(0xffffff, 0x0a1a0e, 1.6))
    const sonne = new THREE.DirectionalLight(0xffffff, 1.8)
    sonne.position.set(200, 400, 300)
    szene.add(sonne)
    const gegen = new THREE.DirectionalLight(akzent, 0.5)
    gegen.position.set(-300, 150, -200)
    szene.add(gegen)

    // Druckbett: Raster alle 10 mm, Rand in der Akzentfarbe. y ist oben (glTF).
    const [bx, by] = bett && bett.length >= 2 ? bett : [256, 256]
    const raster = new THREE.GridHelper(
      Math.max(bx!, by!),
      Math.round(Math.max(bx!, by!) / 10),
      akzent,
      schwach,
    )
    ;(raster.material as THREE.Material).transparent = true
    ;(raster.material as THREE.Material).opacity = 0.35
    raster.scale.set(bx! / Math.max(bx!, by!), 1, by! / Math.max(bx!, by!))
    szene.add(raster)
    const rand = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.PlaneGeometry(bx, by).rotateX(-Math.PI / 2)),
      new THREE.LineBasicMaterial({ color: akzent }),
    )
    szene.add(rand)

    const steuerung = new OrbitControls(kamera, renderer.domElement)
    steuerung.enableDamping = true
    steuerung.dampingFactor = 0.12

    let bild = 0
    const zeichnen = () => {
      bild = 0
      steuerung.update()
      renderer.render(szene, kamera)
    }
    const neu = () => {
      if (!bild) bild = requestAnimationFrame(zeichnen)
    }
    // Gedämpftes Drehen braucht ein paar Bilder nach dem Loslassen.
    steuerung.addEventListener('change', neu)

    const groesse = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (!w || !h) return
      renderer.setSize(w, h, false)
      kamera.aspect = w / h
      kamera.updateProjectionMatrix()
      neu()
    }
    const ro = new ResizeObserver(groesse)
    ro.observe(el)

    const kanten: THREE.LineSegments[] = []
    const flaechen: THREE.Mesh[] = []
    umschalten.current = (an: boolean) => {
      for (const m of flaechen) m.visible = !an
      for (const k of kanten) (k.material as THREE.LineBasicMaterial).opacity = an ? 0.9 : 0.18
      neu()
    }

    let weg = false
    new GLTFLoader().load(
      url,
      (gltf) => {
        if (weg) return
        const wurzel = gltf.scene
        let kasten = new THREE.Box3().setFromObject(wurzel)
        const roh = kasten.getSize(new THREE.Vector3())
        const rohMax = Math.max(roh.x, roh.y, roh.z) || 1
        const sollMax = groesseMm?.length ? Math.max(...groesseMm) : 0
        const faktor = sollMax > 0 ? sollMax / rohMax : rohMax < 5 ? 1000 : 1
        wurzel.scale.setScalar(faktor)
        wurzel.updateMatrixWorld(true)
        kasten = new THREE.Box3().setFromObject(wurzel)
        const mitte = kasten.getCenter(new THREE.Vector3())
        wurzel.position.set(-mitte.x, -kasten.min.y, -mitte.z)
        wurzel.updateMatrixWorld(true)

        wurzel.traverse((o) => {
          const m = o as THREE.Mesh
          if (!m.isMesh) return
          flaechen.push(m)
          // forma schreibt Metall-PBR; ohne Umgebungsbild wird das fast schwarz.
          // Gedruckt wird Kunststoff: matt und ohne Metall.
          for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
            const st = mat as THREE.MeshStandardMaterial
            if (st.isMeshStandardMaterial) {
              st.metalness = 0
              st.roughness = Math.max(st.roughness, 0.6)
            }
          }
          const linie = new THREE.LineSegments(
            new THREE.EdgesGeometry(m.geometry, 25),
            new THREE.LineBasicMaterial({ color: akzent, transparent: true, opacity: 0.18 }),
          )
          m.add(linie)
          kanten.push(linie)
        })
        szene.add(wurzel)
        umschalten.current(drahtRef.current)

        // Kamera so weit weg, dass die umschließende Kugel ins Bild passt (auch hohe Teile)
        const k = new THREE.Box3().setFromObject(wurzel)
        const kugel = k.getBoundingSphere(new THREE.Sphere())
        const ziel = kugel.center
        const r = Math.max(kugel.radius, 10)
        const abstand = (r / Math.sin(THREE.MathUtils.degToRad(kamera.fov / 2))) * 1.1
        const blick = new THREE.Vector3(0.55, 0.5, 0.75).normalize()
        kamera.position.copy(ziel).addScaledVector(blick, abstand)
        kamera.near = r / 100
        kamera.far = abstand * 4 + Math.max(bx!, by!) * 4
        kamera.updateProjectionMatrix()
        steuerung.target.copy(ziel)
        groesse()
      },
      undefined,
      (e) => !weg && setFehler(String((e as Error)?.message ?? e)),
    )

    return () => {
      weg = true
      ro.disconnect()
      if (bild) cancelAnimationFrame(bild)
      steuerung.dispose()
      szene.traverse((o) => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mat = m.material as THREE.Material | THREE.Material[] | undefined
        for (const x of Array.isArray(mat) ? mat : mat ? [mat] : []) x.dispose()
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
    // bett/groesse als Text: neue Arrays gleichen Inhalts sollen nicht neu laden
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, String(bett), String(groesseMm)])

  useEffect(() => {
    drahtRef.current = draht
    umschalten.current(draht)
  }, [draht])

  return (
    <div className={s.dreiD} ref={box}>
      {fehler && (
        <div className={s.dreiDFehler}>
          {t('3D-Ansicht nicht möglich')}: {fehler}
        </div>
      )}
    </div>
  )
}
