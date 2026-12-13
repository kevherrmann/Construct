import { useCodexUsage, useUsage } from '@/api/system'
import { useChat } from '@/stores/chat'

/** Externe API-Modelle teilen weder das Claude- noch das ChatGPT-Abo. */
export function useQuota(hasClaude: boolean) {
  const model = useChat((st) => st.active()?.model ?? '')
  const abo = model.startsWith('openai-codex:')
  const claude = hasClaude && !model.includes(':')
  const anthropicUsage = useUsage(claude)
  const codexUsage = useCodexUsage(abo)
  return { abo, visible: abo || claude, usage: abo ? codexUsage : anthropicUsage }
}
