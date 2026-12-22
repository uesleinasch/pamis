import type { PublishFeedInput } from '@shared/types'

const RELOADABLE_REASONS = new Set(['abnormal-exit', 'killed', 'crashed', 'oom', 'memory-eviction'])

export const RELOAD_WINDOW_MS = 60_000
export const MAX_RELOADS_IN_WINDOW = 3

export function recentReloads(reloads: readonly number[], now: number): number[] {
  return reloads.filter((time) => now - time < RELOAD_WINDOW_MS)
}

export function shouldReloadRenderer(
  reason: string,
  reloads: readonly number[],
  now: number
): boolean {
  if (!RELOADABLE_REASONS.has(reason)) return false
  return recentReloads(reloads, now).length < MAX_RELOADS_IN_WINDOW
}

const WINDOW_NAMES: Record<string, string> = {
  principal: 'A janela principal',
  float: 'A janela do timer flutuante',
  captura: 'A captura rápida'
}

export function rendererGaveUpNotice(label: string, reason: string): PublishFeedInput | null {
  if (reason === 'clean-exit') return null
  const name = WINDOW_NAMES[label] ?? `A janela ${label}`
  return {
    origin: 'sistema',
    tone: 'erro',
    title: `${name} parou e não foi recarregada`,
    body: RELOADABLE_REASONS.has(reason)
      ? `Ela caiu ${MAX_RELOADS_IN_WINDOW + 1} vezes em menos de um minuto. Seus dados estão salvos no banco local; recarregue a janela ou reinicie a Pamis.`
      : `O processo da janela terminou (${reason}). Seus dados estão salvos no banco local; recarregue a janela ou reinicie a Pamis.`
  }
}
