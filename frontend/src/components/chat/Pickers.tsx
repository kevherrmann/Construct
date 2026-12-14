import { useAuthStatus } from '@/api/system'
import { trServer } from '@/lib/serverText'
import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useTranslation } from 'react-i18next'
import { useFolderTree, useFolders } from '@/api/chat'
import { useProviders } from '@/api/providers'
import { CLAUDE_MODELS, EFFORTS, MODES, extModels, modelInfo, provIcon } from '@/lib/chat/models'
import { baseName } from '@/lib/format'
import { useChat } from '@/stores/chat'
import { useDialogs } from '@/stores/dialogs'
import { useSettings } from '@/stores/settings'
import { folderLabel, indexTree, rememberFolder } from '@/lib/chat/folders'
import { FolderNav } from './FolderNav'
import s from './Pickers.module.css'

export type PickerName = 'folder' | 'mode' | 'model' | 'effort'

interface PickerProps {
  name: PickerName
  open: PickerName | null
  setOpen: (p: PickerName | null) => void
  bar: ReactNode
  title?: string
  wide?: boolean
  /** Inhalt scrollt selbst (Ordner-Navigation) — Liste ohne eigene Höhe. */
  flush?: boolean
  /** Ohne Claude Code wirken Ordner und Modus nicht — abgeblendet zeigen. */
  dim?: boolean
  children: ReactNode
}

function Picker({ name, open, setOpen, bar, title, wide, flush, dim, children }: PickerProps) {
  return (
    <div className={`${s.picker} ${dim ? s.dim : ''}`}>
      {open === name && (
        <div
          className={`${s.list} ${wide ? s.wide : ''} ${flush ? s.flush : ''}`}
          onClick={(e) => e.stopPropagation()}
        >
          {children}
        </div>
      )}
      <button
        type="button"
        className={s.bar}
        title={title}
        onClick={(e) => {
          e.stopPropagation()
          setOpen(open === name ? null : name)
        }}
      >
        {bar} <span>▾</span>
      </button>
    </div>
  )
}

function Item({
  sel,
  onClick,
  children,
}: {
  sel?: boolean
  onClick?: () => void
  children: ReactNode
}) {
  return (
    <button type="button" className={`${s.item} ${sel ? s.sel : ''}`} onClick={onClick}>
      {children}
    </button>
  )
}

export function Pickers({
  open,
  setOpen,
}: {
  open: PickerName | null
  setOpen: (p: PickerName | null) => void
}) {
  const { t } = useTranslation()
  // Live aus der Anmeldeprüfung — wer Claude Code nachinstalliert, sieht es ohne Neuladen.
  const bootClaude = useSettings((st) => st.boot.claude)
  const hasClaude = useAuthStatus().data?.cli ?? bootClaude
  const workspace = useSettings((st) => st.boot.workspace)
  const folders = useFolders()
  const tree = useFolderTree()
  const treeIndex = useMemo(() => (tree.data ? indexTree(tree.data) : null), [tree.data])
  const providers = useProviders()
  const provs = useMemo(() => providers.data ?? [], [providers.data])
  const { folder, mode, effort, setFolder, setMode, setModel, setEffort } = useChat(
    useShallow((st) => ({
      folder: st.folder,
      mode: st.mode,
      effort: st.effort,
      setFolder: st.setFolder,
      setMode: st.setMode,
      setModel: st.setModel,
      setEffort: st.setEffort,
    })),
  )
  const model = useChat((st) => st.active()?.model ?? '')

  // Klick irgendwo sonst schließt das offene Menü.
  useEffect(() => {
    if (!open) return
    const close = () => setOpen(null)
    document.addEventListener('click', close)
    return () => document.removeEventListener('click', close)
  }, [open, setOpen])

  // Erster Ordner der Liste = der echte Arbeitsordner des Servers. Kein fest
  // verdrahteter Pfad: unter Windows und nativ ist das ein ganz anderer.
  useEffect(() => {
    if (folder == null && folders.data?.[0]) setFolder(folders.data[0])
  }, [folder, folders.data, setFolder])

  // Ohne Claude Code wäre ein Claude-Modell eine Sackgasse: die erste Nachricht
  // liefe in "claude nicht gefunden". Sobald die Anbieterliste da ist, EINMAL
  // auf ein externes Modell schalten — danach darf man frei wählen.
  const autoPicked = useRef(false)
  useEffect(() => {
    if (autoPicked.current || hasClaude || !providers.data) return
    autoPicked.current = true
    const e = extModels(providers.data)[0]
    if (e && !model.includes(':')) setModel(e.v)
  }, [hasClaude, model, providers.data, setModel])

  const pick =
    <A extends unknown[]>(fn: (...a: A) => void) =>
    (...a: A) => {
      fn(...a)
      setOpen(null)
    }
  const claudeHint = hasClaude
    ? ''
    : t(
        ' — wirkt nur mit Claude Code. Die Chat-Modelle (ChatGPT, Gemini …) haben keinen Zugriff auf Dateien.',
      )
  const curMode = MODES.find((m) => m.v === mode) ?? MODES[0]
  const curModel = modelInfo(model, provs) ?? CLAUDE_MODELS[0]!
  const curEffort = EFFORTS.find((e) => e.v === effort) ?? EFFORTS[0]
  const shownFolder = folder ?? workspace

  return (
    <div className={s.bars}>
      <Picker
        name="folder"
        dim={!hasClaude}
        flush={!!tree.data}
        open={open}
        setOpen={setOpen}
        title={t('Arbeitsordner') + claudeHint}
        bar={
          <>
            📂{' '}
            <span className={s.name} title={shownFolder}>
              {folderLabel(shownFolder, treeIndex)}
            </span>
          </>
        }
      >
        {tree.data ? (
          <FolderNav
            tree={tree.data}
            current={folder}
            onClose={() => setOpen(null)}
            onPick={pick((p: string) => {
              rememberFolder(p)
              setFolder(p)
            })}
          />
        ) : (
          (folders.data ?? []).map((p) => (
            <Item key={p} sel={p === folder} onClick={pick(() => setFolder(p))}>
              <span title={p}>📂 {baseName(p)}</span>
            </Item>
          ))
        )}
      </Picker>
      {open === 'mode' ? (
        <Picker
          name="mode"
          dim={!hasClaude}
          open={open}
          setOpen={setOpen}
          title={t('Berechtigungs-Modus') + claudeHint}
          bar={
            <>
              <span>{curMode.l.split(' ')[0]}</span>{' '}
              <span className={s.name}>{t(curMode.l.split(' ').slice(1).join(' '))}</span>
            </>
          }
        >
          {MODES.map((m) => (
            <Item key={m.v} sel={m.v === mode} onClick={pick(() => setMode(m.v))}>
              {m.l.split(' ')[0]} {t(m.l.split(' ').slice(1).join(' '))}{' '}
              <span className={s.muted}>— {t(m.d)}</span>
            </Item>
          ))}
        </Picker>
      ) : mode !== 'bypassPermissions' ? (
        <span className={s.modeStatus}>{t(curMode.l)}</span>
      ) : null}
      <Picker
        name="model"
        open={open}
        setOpen={setOpen}
        wide
        bar={
          <>
            🧠{' '}
            <span>
              {curModel.prov ? `${provIcon(curModel.prov)} ` : ''}
              {t(curModel.l)}
            </span>
          </>
        }
      >
        <div className={s.head}>
          {t('CLAUDE · VOLLER ZUGRIFF (TOOLS, DATEIEN)')}
          {hasClaude ? '' : t(' — NICHT INSTALLIERT')}
        </div>
        {CLAUDE_MODELS.map((m) => (
          <Item key={m.v} sel={m.v === curModel.v} onClick={pick(() => setModel(m.v))}>
            🧠 {t(m.l)} <span className={s.muted}>— {t(m.d)}</span>
          </Item>
        ))}
        {provs
          .filter((p) => p.configured)
          .map((p) => (
            <div key={p.id}>
              <div className={s.head}>
                {provIcon(p.id)} {p.label.toUpperCase()} · {t('ÜBER HERMES')}
              </div>
              {!p.models?.length && (
                <Item>
                  <span className={s.muted}>
                    {p.error ? `⚠ ${trServer(p.error)}` : t('(keine Modelle gefunden)')}
                  </span>
                </Item>
              )}
              {(p.models ?? []).map((mid) => {
                const cap = p.tools?.[mid]
                const v = `${p.id}:${mid}`
                return (
                  <Item key={v} sel={v === curModel.v} onClick={pick(() => setModel(v))}>
                    {provIcon(p.id)} {mid}
                    {cap === true ? ' ⚡' : cap == null ? ' ⚡?' : ''}{' '}
                    <span className={s.muted}>
                      — {p.label}
                      {cap === true
                        ? t(' · mit Werkzeugen')
                        : cap == null
                          ? t(' · Werkzeuge unbestätigt')
                          : ''}
                    </span>
                  </Item>
                )
              })}
            </div>
          ))}
        <div className={s.head} />
        <Item onClick={pick(() => useDialogs.getState().open('providers'))}>
          ⚙ <b>{t('KI-Anbieter einrichten…')}</b>{' '}
          <span className={s.muted}>— ChatGPT, Gemini, DeepSeek, Ollama</span>
        </Item>
      </Picker>
      <Picker
        name="effort"
        dim={!hasClaude || !!curModel.prov}
        open={open}
        setOpen={setOpen}
        title={t('Aufwand — wie gründlich Claude nachdenkt') + claudeHint}
        bar={
          <>
            💪 <span className={s.name}>{t(curEffort.l)}</span>
          </>
        }
      >
        {EFFORTS.map((e) => (
          <Item key={e.v} sel={e.v === effort} onClick={pick(() => setEffort(e.v))}>
            💪 {t(e.l)} <span className={s.muted}>— {t(e.d)}</span>
          </Item>
        ))}
      </Picker>
    </div>
  )
}
