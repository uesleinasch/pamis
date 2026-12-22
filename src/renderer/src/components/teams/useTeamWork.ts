import { useMemo } from 'react'
import type { Task } from '@shared/types'
import { useLiveLoad } from '@renderer/hooks/useLiveLoad'
import { groupIntakes, type Intake } from './teamWork'

const HISTORY_LIMIT = 200

export interface TeamWork {
  tasks: Task[]
  intakes: Intake[]
}

export function useTeamWork(teamId: number): TeamWork | null {
  const { data } = useLiveLoad(
    String(teamId),
    () =>
      Promise.all([
        window.api.listTasks({ teamId, status: 'all', sort: 'updated' }),
        window.api.teamQueue(teamId),
        window.api.listWorkflowRuns({ team_id: teamId, limit: HISTORY_LIMIT })
      ]),
    { what: 'o trabalho do time', on: { tasks: true, workflows: true, runs: true } }
  )

  return useMemo(
    () => (data ? { tasks: data[0], intakes: groupIntakes(data[2], data[1]) } : null),
    [data]
  )
}
