import type { TaskTeamState, TeamEntryWorkflow, TeamMember } from '@shared/types'
import { useLiveLoad, type LiveLoad } from '@renderer/hooks/useLiveLoad'
import { groupIntakes, type Intake } from './teamWork'

export interface TaskTeam {
  state: TaskTeamState
  intake: Intake | null
  entries: TeamEntryWorkflow[]
  members: TeamMember[]
}

export function useTaskTeam(taskId: number, teamId: number | null): LiveLoad<TaskTeam | null> {
  return useLiveLoad<TaskTeam | null>(
    teamId == null ? null : `${taskId}:${teamId}`,
    async () => {
      const [state, entries, members] = await Promise.all([
        window.api.taskTeamState(taskId),
        window.api.teamIntakePreview(teamId as number),
        window.api.listMembers(teamId as number)
      ])
      return state && { state, intake: groupIntakes([], state.intake)[0] ?? null, entries, members }
    },
    {
      what: 'o time da tarefa',
      on: { tasks: true, workflows: true, runs: true },
      firstError: 'state'
    }
  )
}
