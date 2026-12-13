import { useQuery, type QueryClient } from '@tanstack/react-query'
import { apiGet, apiPost } from '@/lib/api'

// Externe KI-Anbieter (llm.public_providers) — ohne Keys, nur key_set.
export interface Provider {
  id: string
  label: string
  hint: string
  needs_key: boolean
  /** Anmeldung mit Konto statt Key (ChatGPT-Abo); key_set = angemeldet. */
  login?: boolean
  key_set: boolean
  base_url: string
  default_base: string
  configured: boolean
  models: string[]
  /** true = sicher werkzeugfähig, null = unbekannt. */
  tools: Record<string, boolean | null>
  /** Wie viele Modelle ohne Werkzeug-Aufrufe ausgeblendet wurden. */
  hidden: number
  error: string
}

const fetchProviders = async (refresh = false) => {
  const list = await apiGet<Provider[]>('/api/llm/providers' + (refresh ? '?refresh=1' : ''))
  return Array.isArray(list) ? list : []
}

export const useProviders = () =>
  useQuery({ queryKey: ['llm-providers'], queryFn: () => fetchProviders() })

/**
 * Modell-Listen am Server frisch abfragen (statt aus dessen Cache) und allen
 * Nutzern der Liste — Dialog wie 🧠-Picker — unterschieben.
 */
export async function refreshProviders(qc: QueryClient) {
  try {
    qc.setQueryData(['llm-providers'], await fetchProviders(true))
  } catch {
    await qc.invalidateQueries({ queryKey: ['llm-providers'] })
  }
}

export interface ProviderSave {
  id: string
  enabled: boolean
  api_key?: string
  base_url?: string
}

export const saveProvider = (body: ProviderSave) =>
  apiPost<{ ok: boolean; models: number; error: string }>('/api/llm/providers', body)

// ---------- ChatGPT-Abo: Anmeldung per Gerätecode (server/codex.py) ----------
export interface CodexLogin {
  running: boolean
  done: boolean
  ok: boolean
  /** Seite, auf der der Code eingegeben wird. */
  url: string
  code: string
  error: string
  logged_in: boolean
}

export const codexLoginState = () => apiGet<CodexLogin>('/api/llm/codex/login')
export const codexLoginStart = () =>
  apiPost<{ ok: boolean; error?: string }>('/api/llm/codex/login')
export const codexLoginCancel = () => apiPost<{ ok: boolean }>('/api/llm/codex/cancel')
export const codexLogout = () => apiPost<{ ok: boolean; error: string }>('/api/llm/codex/logout')

// ---------- Ollama (app.ollama_models) ----------
export interface Progress {
  status: string
  total: number
  completed: number
  done: boolean
  error: string
}

export interface OllamaModels {
  installed: { name: string; size: number; param: string; quant: string }[]
  catalog: { name: string; size: string; desc: string }[]
  pulls: Record<string, Progress>
  error: string
  /** Programm vorhanden? */
  bin: boolean
  /** Eigene Installation (~/.cody-ollama); null = keine frische Meldung. */
  install: Progress | null
  reachable: boolean
}

/** Läuft gerade etwas, das man beobachten muss (Download, Installation)? */
export const ollamaBusy = (d?: OllamaModels) =>
  !!d &&
  ((!d.reachable && !!d.install && !d.install.done) ||
    Object.values(d.pulls ?? {}).some((p) => !p.done))

export const useOllama = (enabled: boolean) =>
  useQuery({
    queryKey: ['ollama'],
    queryFn: () => apiGet<OllamaModels>('/api/ollama/models'),
    enabled,
    // Downloads laufen server-seitig; solange einer läuft, Fortschritt pollen.
    refetchInterval: (q) => (ollamaBusy(q.state.data) ? 1200 : false),
  })

export const ollamaInstall = () => apiPost<unknown>('/api/ollama/install')
export const ollamaPull = (model: string) => apiPost<unknown>('/api/ollama/pull', { model })
export const ollamaCancel = (model: string) =>
  apiPost<{ cancelled: boolean }>('/api/ollama/pull_cancel', { model })
export const ollamaDelete = (model: string) =>
  apiPost<{ deleted: boolean }>('/api/ollama/delete', { model })
