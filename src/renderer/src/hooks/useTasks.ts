import { useState, useEffect, useCallback, useRef } from 'react'
import type { Task, CreateTaskInput, TaskListFilters } from '@shared/types'

interface UseTasksReturn {
  tasks: Task[]
  total: number
  loading: boolean
  error: string | null
  hasMore: boolean
  loadMore: () => void
  refreshTasks: () => Promise<void>
  createTask: (data: CreateTaskInput) => Promise<Task>
  deleteTask: (id: number) => Promise<void>
  archiveTask: (id: number) => Promise<void>
}

const SEARCH_DEBOUNCE_MS = 250
export const TASK_PAGE_SIZE = 30

export function useTasks(filters: TaskListFilters = {}, paged = true): UseTasksReturn {
  const [tasks, setTasks] = useState<Task[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Serializado para que a identidade do objeto de filtros não dispare buscas redundantes.
  const filtersKey = JSON.stringify(filters)
  const filtersRef = useRef(filters)
  filtersRef.current = filters
  const limitRef = useRef<number | undefined>(TASK_PAGE_SIZE)
  const requestRef = useRef(0)

  const fetchTasks = useCallback(async (): Promise<void> => {
    const request = ++requestRef.current
    const current = filtersRef.current
    try {
      const [result, count] = await Promise.all([
        window.api.listTasks({ ...current, limit: limitRef.current, offset: undefined }),
        window.api.countTasks({ ...current, limit: undefined, offset: undefined })
      ])
      if (request !== requestRef.current) return
      setTasks(result)
      setTotal(count)
      setError(null)
    } catch (err) {
      if (request !== requestRef.current) return
      console.error('Falha ao carregar tarefas:', err)
      setError(err instanceof Error ? err.message : 'Falha ao carregar tarefas')
    } finally {
      if (request === requestRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    const load = (): void => {
      limitRef.current = paged ? TASK_PAGE_SIZE : undefined
      setLoading(true)
      void fetchTasks()
    }
    if (!filtersRef.current.search?.trim()) {
      load()
      return
    }

    const timeout = setTimeout(load, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timeout)
  }, [filtersKey, paged, fetchTasks])

  const hasMore = tasks.length < total
  const loadMore = useCallback((): void => {
    if (loading || limitRef.current === undefined || limitRef.current > tasks.length) return
    limitRef.current += TASK_PAGE_SIZE
    void fetchTasks()
  }, [loading, tasks.length, fetchTasks])

  const createTask = useCallback(
    async (data: CreateTaskInput): Promise<Task> => {
      const task = await window.api.createTask(data)
      await fetchTasks()
      return task
    },
    [fetchTasks]
  )

  const deleteTask = useCallback(
    async (id: number): Promise<void> => {
      await window.api.deleteTask(id)
      await fetchTasks()
    },
    [fetchTasks]
  )

  const archiveTask = useCallback(
    async (id: number): Promise<void> => {
      await window.api.archiveTask(id)
      await fetchTasks()
    },
    [fetchTasks]
  )

  return {
    tasks,
    total,
    loading,
    error,
    hasMore,
    loadMore,
    refreshTasks: fetchTasks,
    createTask,
    deleteTask,
    archiveTask
  }
}
