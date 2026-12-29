import { useCallback, useEffect, useState } from 'react'
import { localDateString } from '@shared/dueState'
import { teamQueueIndicator } from '@renderer/components/teams/teamWork'
import { subscribeLive } from '@renderer/hooks/useLiveLoad'
import { useFeedCounts } from '@renderer/hooks/useFeed'
import { useMemoryPending } from '@renderer/hooks/useMemory'
import { isWeeklyReviewOverdue } from './navigation'

export interface NavCounts {
  inbox: number
  today: number
  activeProjects: number
  reviewOverdue: boolean
  pausedRuns: number
  waitingRuns: number
  teamQueue: ReturnType<typeof teamQueueIndicator>
  feedPending: number
  memoryPending: number
}

const EMPTY: NavCounts = {
  inbox: 0,
  today: 0,
  activeProjects: 0,
  reviewOverdue: false,
  pausedRuns: 0,
  waitingRuns: 0,
  teamQueue: null,
  feedPending: 0,
  memoryPending: 0
}

export function useNavCounts(pathname: string): NavCounts {
  const [counts, setCounts] =
    useState<
      Omit<NavCounts, 'pausedRuns' | 'waitingRuns' | 'teamQueue' | 'feedPending' | 'memoryPending'>
    >(EMPTY)
  const [stopped, setStopped] = useState({ pausedRuns: 0, waitingRuns: 0 })
  const [teamQueue, setTeamQueue] = useState<NavCounts['teamQueue']>(null)
  const feed = useFeedCounts()
  const memoryPending = useMemoryPending()

  const load = useCallback(async (): Promise<void> => {
    try {
      const now = new Date()
      const [inbox, todayTasks, projects, reviews] = await Promise.all([
        window.api.countTasks({ status: 'inbox' }),
        window.api.getTasksForDate(localDateString(now)),
        window.api.listProjects('active'),
        window.api.listWeeklyReviews()
      ])
      setCounts({
        inbox,
        today: todayTasks.filter((task) => task.status !== 'finalizada').length,
        activeProjects: projects.length,
        reviewOverdue: isWeeklyReviewOverdue(reviews, now)
      })
    } catch (error) {
      console.error('Falha ao carregar os contadores da navegação:', error)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load, pathname])

  useEffect(() => subscribeLive({ tasks: true }, () => void load()), [load])

  useEffect(() => {
    const loadPaused = (): void =>
      void window.api
        .listWorkflowRuns({ status: ['pausada', 'aguardando'] })
        .then((runs) =>
          setStopped({
            pausedRuns: runs.filter((r) => r.status === 'pausada').length,
            waitingRuns: runs.filter((r) => r.status === 'aguardando').length
          })
        )
        .catch((error) => console.error('Falha ao contar as execuções pausadas:', error))
    const loadTeams = (): void =>
      void window.api
        .teamQueueCounts()
        .then((counts) => setTeamQueue(teamQueueIndicator(counts)))
        .catch((error) => console.error('Falha ao contar as filas dos times:', error))
    const loadRuns = (): void => {
      loadPaused()
      loadTeams()
    }
    loadRuns()
    return subscribeLive({ workflows: true, runs: true }, loadRuns)
  }, [])

  return { ...counts, ...stopped, teamQueue, feedPending: feed?.pending ?? 0, memoryPending }
}
