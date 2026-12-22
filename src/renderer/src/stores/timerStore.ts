import { create } from 'zustand'
import type { Task, TimeEntry } from '@shared/types'
import { timeLeakNoticeStep, type WorkflowPrefs } from '@shared/workflowPrefs'
import { getWorkflowPrefs, workflowPrefsLoaded } from '@renderer/lib/workflowPrefs'
import { shouldBootstrapTimerStore } from './timerWindow'

const lastTimeLeakNotification: Record<number, number | null> = {}
let timeLeakBaseline: WorkflowPrefs | null = null
let syncSeq = 0

export interface ActiveTimer {
  task: Task
  entry: TimeEntry
  displaySeconds: number
}

interface TimerState {
  timers: Record<number, ActiveTimer>
  intervalId: number | null

  // Internas
  tick: () => void
  startInterval: () => void
  stopInterval: () => void
  pushFloat: () => void

  // Ações
  startTimer: (taskId: number) => Promise<void>
  stopTimer: (taskId: number) => Promise<void>
  stopAllTimers: () => Promise<void>
  resetTimer: (taskId: number) => Promise<void>
  removeTimer: (taskId: number) => void
  syncWithDatabase: () => void
}

function computeSeconds(timer: ActiveTimer): number {
  const startTime = new Date(timer.entry.start_time).getTime()
  const elapsed = Math.floor((Date.now() - startTime) / 1000)
  return timer.task.total_seconds + elapsed
}

export const useTimerStore = create<TimerState>((set, get) => ({
  timers: {},
  intervalId: null,

  pushFloat: () => {
    const { timers } = get()
    const list = Object.values(timers).map((t) => ({
      taskId: t.task.id,
      taskName: t.task.name,
      category: t.task.category,
      seconds: t.displaySeconds
    }))
    if (list.length > 0) {
      window.api.updateFloatTimer(list)
    } else {
      window.api.clearFloatTimer().catch((err) => {
        console.error('[TimerStore] Erro em clearFloatTimer():', err)
      })
    }
  },

  tick: () => {
    const { timers } = get()
    const ids = Object.keys(timers)
    if (ids.length === 0) {
      get().stopInterval()
      return
    }

    const next: Record<number, ActiveTimer> = {}
    const prefs = workflowPrefsLoaded() ? getWorkflowPrefs() : null
    const rebase = prefs !== null && prefs !== timeLeakBaseline
    if (rebase) timeLeakBaseline = prefs
    for (const key of ids) {
      const id = Number(key)
      const timer = timers[id]
      const seconds = computeSeconds(timer)
      next[id] = { ...timer, displaySeconds: seconds }

      if (!prefs || timer.task.category !== 'time_leak') continue
      const step = timeLeakNoticeStep(seconds, prefs)
      const known = id in lastTimeLeakNotification
      const previous = lastTimeLeakNotification[id]
      lastTimeLeakNotification[id] = step
      if (step === null || !known || rebase || step === previous) continue
      const hours = Math.floor(seconds / 3600)
      const minutes = Math.floor((seconds % 3600) / 60)
      window.api.showNotification(
        'Time leak',
        `A tarefa "${timer.task.name}" já está em ${hours}h${minutes}min. Considere finalizá-la!`,
        id
      )
    }
    set({ timers: next })
    get().pushFloat()
  },

  startInterval: () => {
    const { intervalId } = get()
    if (intervalId !== null) return
    const id = window.setInterval(() => get().tick(), 1000)
    set({ intervalId: id })
  },

  stopInterval: () => {
    const { intervalId } = get()
    if (intervalId !== null) {
      window.clearInterval(intervalId)
      set({ intervalId: null })
    }
  },

  startTimer: async (taskId) => {
    syncSeq++
    // Não para outros timers — modo sempre paralelo.
    await window.api.startTask(taskId)
    const task = await window.api.getTask(taskId)
    const entry = await window.api.getActiveTimeEntry(taskId)
    if (!task || !entry) return

    set((state) => ({
      timers: {
        ...state.timers,
        [taskId]: { task, entry, displaySeconds: task.total_seconds }
      }
    }))
    get().startInterval()
    get().pushFloat()
  },

  stopTimer: async (taskId) => {
    syncSeq++
    await window.api.stopTask(taskId)
    get().removeTimer(taskId)
  },

  stopAllTimers: async () => {
    syncSeq++
    const ids = Object.keys(get().timers).map(Number)
    for (const id of ids) {
      await window.api.stopTask(id)
    }
    get().stopInterval()
    set({ timers: {} })
    get().pushFloat()
  },

  resetTimer: async (taskId) => {
    syncSeq++
    await window.api.resetTask(taskId)
    get().removeTimer(taskId)
  },

  removeTimer: (taskId) => {
    delete lastTimeLeakNotification[taskId]
    set((state) => {
      const next = { ...state.timers }
      delete next[taskId]
      return { timers: next }
    })
    if (Object.keys(get().timers).length === 0) {
      get().stopInterval()
    }
    get().pushFloat()
  },

  syncWithDatabase: () => {
    const sync = ++syncSeq
    window.api
      .listRunningTasks()
      .then(async (running) => {
        const next: Record<number, ActiveTimer> = {}
        for (const task of running) {
          const entry = await window.api.getActiveTimeEntry(task.id)
          if (entry) {
            next[task.id] = { task, entry, displaySeconds: task.total_seconds }
          }
        }
        if (sync !== syncSeq) return
        for (const id of Object.keys(lastTimeLeakNotification)) {
          if (!(id in next)) delete lastTimeLeakNotification[Number(id)]
        }
        set({ timers: next })
        if (Object.keys(next).length > 0) {
          get().startInterval()
          get().tick()
        } else {
          get().stopInterval()
          get().pushFloat()
        }
      })
      .catch((error) => {
        console.error('Erro ao sincronizar timers:', error)
      })
  }
}))

// Inicializar a store quando o app carrega
if (typeof window !== 'undefined' && shouldBootstrapTimerStore(window.location.hash)) {
  getWorkflowPrefs()
  setTimeout(() => {
    useTimerStore.getState().syncWithDatabase()
  }, 100)
  window.api.onTasksRefresh(() => useTimerStore.getState().syncWithDatabase())
}
