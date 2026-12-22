import type { TeamSummary } from '@shared/types'
import { useLiveLoad } from './useLiveLoad'

export function useTeams(tolerateError = false): TeamSummary[] | null {
  const { data, error } = useLiveLoad('all', () => window.api.listTeams(), {
    what: 'os times',
    on: { workflows: true, runs: true },
    firstError: tolerateError ? 'state' : 'boundary'
  })
  return data ?? (error ? [] : null)
}
