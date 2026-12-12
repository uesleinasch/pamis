import { powerMonitor } from 'electron'
import { cutOpenTimerSessions, recordTimerHeartbeat } from './database'
import { tellFeed } from './feedService'
import {
  CUT_TASK_STATUS,
  HEARTBEAT_INTERVAL_MS,
  movesAfterCut,
  timerCutFeedInput,
  type CutSession
} from './timerSessions'
import type { TaskStatus } from '@shared/types'

export interface TimerGuardDeps {
  changeStatus: (taskId: number, status: TaskStatus) => void
  afterCut: (taskIds: number[]) => void
}

let interval: NodeJS.Timeout | null = null
let deps: TimerGuardDeps | null = null

function report(cuts: CutSession[]): void {
  if (cuts.length === 0) return
  for (const cut of cuts) {
    if (movesAfterCut(cut)) {
      try {
        deps?.changeStatus(cut.taskId, CUT_TASK_STATUS)
      } catch (error) {
        console.error('[timer] falha ao tirar a task de executando:', error)
      }
    }
    tellFeed(timerCutFeedInput(cut))
  }
  deps?.afterCut([...new Set(cuts.map((cut) => cut.taskId))])
}

function beat(): void {
  try {
    report(recordTimerHeartbeat(Date.now()))
  } catch (error) {
    console.error('[timer] falha no heartbeat:', error)
  }
}

export function startTimerGuard(guardDeps: TimerGuardDeps): void {
  deps = guardDeps
  try {
    report(cutOpenTimerSessions(Date.now()))
  } catch (error) {
    console.error('[timer] falha ao fechar sessões abertas:', error)
  }
  interval = setInterval(beat, HEARTBEAT_INTERVAL_MS)
  powerMonitor.on('suspend', beat)
  powerMonitor.on('resume', beat)
}

export function stopTimerGuard(): void {
  if (!interval) return
  clearInterval(interval)
  interval = null
  powerMonitor.off('suspend', beat)
  powerMonitor.off('resume', beat)
  beat()
}
