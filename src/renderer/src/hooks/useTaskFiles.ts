import { useCallback, useEffect, useRef, useState } from 'react'
import type { FileReadResult, FilesListResult } from '@shared/filesTypes'
import { subscribeLive } from './useLiveLoad'
import { useWindowFocus } from './useWindowFocus'

export interface OpenFile {
  path: string
  result?: FileReadResult
}

export interface TaskFiles {
  dirs: Record<string, FilesListResult>
  error: unknown
  busy: boolean
  file: OpenFile | null
  loadDir: (path: string) => Promise<void>
  openFile: (path: string | null) => void
  reload: () => Promise<void>
}

export function useTaskFiles(taskId: number, dir: string | null, active: boolean): TaskFiles {
  const [dirs, setDirs] = useState<Record<string, FilesListResult>>({})
  const [error, setError] = useState<unknown>()
  const [busy, setBusy] = useState(false)
  const [file, setFile] = useState<OpenFile | null>(null)
  const dirsRef = useRef(dirs)
  dirsRef.current = dirs
  const fileRef = useRef(file)
  fileRef.current = file

  const readInto = useCallback(
    async (path: string): Promise<void> => {
      let result: FileReadResult
      try {
        result = await window.api.filesRead(taskId, path)
      } catch (err) {
        result = { ok: false, reason: 'error', message: String(err) }
      }
      setFile((current) => (current?.path === path ? { path, result } : current))
    },
    [taskId]
  )

  const loadDir = useCallback(
    async (path: string): Promise<void> => {
      const result = await window.api.filesList(taskId, path)
      setDirs((current) => ({ ...current, [path]: result }))
    },
    [taskId]
  )

  const reload = useCallback(async (): Promise<void> => {
    setBusy(true)
    try {
      const paths = Object.keys(dirsRef.current)
      if (!paths.includes('')) paths.push('')
      const results = await Promise.all(paths.map((p) => window.api.filesList(taskId, p)))
      const next: Record<string, FilesListResult> = {}
      paths.forEach((path, i) => {
        const result = results[i]
        if (path === '' || result.ok || result.reason === 'denied') next[path] = result
      })
      setDirs(next)
      setError(undefined)
      const open = fileRef.current?.path
      if (open) await readInto(open)
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }, [taskId, readInto])

  const openFile = useCallback(
    (path: string | null): void => {
      setFile(path === null ? null : { path })
      if (path !== null) void readInto(path)
    },
    [readInto]
  )

  useEffect(() => {
    setDirs({})
    setFile(null)
    dirsRef.current = {}
    fileRef.current = null
  }, [taskId, dir])

  useEffect(() => {
    if (!active) return
    void reload()
    return subscribeLive({ tasks: true }, () => void reload())
  }, [active, reload, dir])

  useWindowFocus(active ? () => void reload() : null)

  return { dirs, error, busy, file, loadDir, openFile, reload }
}
