import { powerMonitor } from 'electron'
import { cutOpenTimerSessions, recordTimerHeartbeat } from './database'
import { tellFeed } from './feedService'
import { HEARTBEAT_INTERVAL_MS, timerCutFeedInput, type CutSession } from './timerSessions'

let interval: NodeJS.Timeout | null = null
let notifyCut: (taskIds: number[]) => void = () => undefined

function report(cuts: CutSession[]): void {
  if (cuts.length === 0) return
  for (const cut of cuts) tellFeed(timerCutFeedInput(cut))
  notifyCut([...new Set(cuts.map((cut) => cut.taskId))])
}

function beat(): void {
  try {
    report(recordTimerHeartbeat(Date.now()))
  } catch (error) {
    console.error('[timer] falha no heartbeat:', error)
  }
}

export function startTimerGuard(onCut: (taskIds: number[]) => void): void {
  notifyCut = onCut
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
