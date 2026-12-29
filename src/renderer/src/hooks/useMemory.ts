import type { MemoryFactView, MemorySuggestionView } from '@shared/memory'
import { useLiveLoad } from './useLiveLoad'

export interface UseMemoryReturn {
  facts: MemoryFactView[] | undefined
  suggestions: MemorySuggestionView[] | undefined
  error: unknown
  reload: () => void
}

async function loadMemory(): Promise<Pick<UseMemoryReturn, 'facts' | 'suggestions'>> {
  const [facts, suggestions] = await Promise.all([
    window.api.listMemory(),
    window.api.listMemorySuggestions()
  ])
  return { facts, suggestions }
}

export function useMemory(): UseMemoryReturn {
  const { data, error, reload } = useLiveLoad('memory', loadMemory, {
    what: 'a memória',
    on: { tasks: true },
    firstError: 'state'
  })
  return { facts: data?.facts, suggestions: data?.suggestions, error, reload }
}

export function useMemoryPending(): number {
  const { data } = useLiveLoad('memory:pending', () => window.api.countMemorySuggestions(), {
    what: 'a fila da memória',
    on: { tasks: true },
    firstError: 'state'
  })
  return data ?? 0
}
