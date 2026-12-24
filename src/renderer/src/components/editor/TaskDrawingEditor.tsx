import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { App } from 'antd'
import {
  CaptureUpdateAction,
  Excalidraw,
  exportToBlob,
  hashElementsVersion,
  restoreElements
} from '@excalidraw/excalidraw'
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types'
import type { OrderedExcalidrawElement } from '@excalidraw/excalidraw/element/types'
import type { NotesOwner } from '@shared/types'
import { ensureExcalidrawAssetPath } from './drawingAssetPath'
import { saveOwnerDrawing } from './notesOwner'
import { rememberSent, remoteAction } from './notesSync'
import { ExternalChangeAlert } from '@renderer/components/workflow/CatalogEditor'
import { useLeaveGuard } from '@renderer/components/workflow/useLeaveGuard'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import '@excalidraw/excalidraw/index.css'

ensureExcalidrawAssetPath()

export interface TaskDrawingEditorHandle {
  flushSave: () => Promise<void>
}

interface TaskDrawingEditorProps {
  owner: NotesOwner
  initialDrawing: string | null
  onChange?: () => void
  onSaved?: (drawing: string) => void
  readOnly?: boolean
}

const DEBOUNCE_MS = 800

interface Scene {
  elements: readonly OrderedExcalidrawElement[]
  appState: AppState
  files: BinaryFiles
}

interface StoredDrawing {
  elements: unknown[]
  appState?: Record<string, unknown>
  files?: Record<string, unknown>
}

interface SyncState {
  base: string
  sent: string[]
  inFlight: number
  failed: boolean
}

const sceneKey = (elements: readonly OrderedExcalidrawElement[], appState: AppState): string =>
  `${hashElementsVersion(elements)}:${appState.viewBackgroundColor}`

const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : String(e))

function parseDrawing(raw: string | null): StoredDrawing | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as StoredDrawing
    return Array.isArray(parsed.elements) ? parsed : null
  } catch {
    return null
  }
}

export const TaskDrawingEditor = forwardRef<TaskDrawingEditorHandle, TaskDrawingEditorProps>(
  function TaskDrawingEditor({ owner, initialDrawing, onChange, onSaved, readOnly = false }, ref) {
    const { kind, id } = owner
    const { mode } = useThemeSettings()
    const { message } = App.useApp()
    const messageRef = useRef(message)
    messageRef.current = message
    const apiRef = useRef<ExcalidrawImperativeAPI | null>(null)
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const pendingSceneRef = useRef<Scene | null>(null)
    const cleanKeyRef = useRef<string | null>(null)
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    const onSavedRef = useRef(onSaved)
    onSavedRef.current = onSaved
    const [stored] = useState(() => parseDrawing(initialDrawing))

    const remote = initialDrawing ?? ''
    const syncRef = useRef<SyncState>({ base: remote, sent: [], inFlight: 0, failed: false })
    const conflictRef = useRef<string | null>(null)
    const [conflict, setConflict] = useState<string | null>(null)
    const subject = kind === 'page' ? 'O desenho desta página' : 'Este desenho'
    const leaveTexts = useMemo(
      () => ({
        title: 'Sair sem salvar?',
        text: `${subject} mudou fora daqui e as suas mudanças ainda não foram salvas. Se sair agora, elas se perdem e fica a versão nova. Para guardar as suas, fique e escolha Manter as minhas no aviso.`
      }),
      [subject]
    )
    useLeaveGuard(conflict !== null, leaveTexts)

    const persistScene = useCallback(
      async ({ elements, appState, files }: Scene): Promise<void> => {
        const visible = elements.filter((e) => !e.isDeleted)
        const drawing = JSON.stringify({
          elements: visible,
          // appState inteiro carrega estado volátil (cursor, seleção, collaborators) que não
          // interessa persistir e chega a conter referências não serializáveis.
          appState: { viewBackgroundColor: appState.viewBackgroundColor },
          files
        })

        let preview: Uint8Array | null = null
        if (visible.length > 0) {
          const blob = await exportToBlob({
            elements: visible,
            appState: { ...appState, exportBackground: true },
            files,
            mimeType: 'image/png',
            exportPadding: 16
          })
          preview = new Uint8Array(await blob.arrayBuffer())
        }

        if (conflictRef.current !== null) return
        const s = syncRef.current
        s.sent = rememberSent(s.sent, drawing)
        s.inFlight++
        try {
          await saveOwnerDrawing({ kind, id }, drawing, preview)
          s.failed = false
          s.base = drawing
        } catch (e) {
          s.failed = true
          messageRef.current.error({
            key: 'drawing-save',
            content: `O desenho não foi salvo: ${errorMessage(e)}`
          })
          throw e
        } finally {
          s.inFlight--
        }
        onSavedRef.current?.(drawing)
      },
      [kind, id]
    )

    const persist = useCallback(async (): Promise<void> => {
      const api = apiRef.current
      if (!api) return
      const appState = api.getAppState()
      cleanKeyRef.current = sceneKey(api.getSceneElementsIncludingDeleted(), appState)
      await persistScene({ elements: api.getSceneElements(), appState, files: api.getFiles() })
    }, [persistScene])

    const handleChange = useCallback(
      (elements: readonly OrderedExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
        if (readOnly) return
        const key = sceneKey(elements, appState)
        if (cleanKeyRef.current === null) cleanKeyRef.current = key
        if (key === cleanKeyRef.current) return
        onChangeRef.current?.()
        pendingSceneRef.current = { elements, appState, files }
        if (debounceRef.current) clearTimeout(debounceRef.current)
        debounceRef.current = setTimeout(() => {
          if (conflictRef.current !== null) return
          pendingSceneRef.current = null
          persist().catch((e) => console.error('Falha ao salvar o desenho:', e))
        }, DEBOUNCE_MS)
      },
      [persist, readOnly]
    )

    const loadScene = useCallback((raw: string): void => {
      const api = apiRef.current
      if (!api) return
      const scene = parseDrawing(raw)
      const appState = {
        viewBackgroundColor:
          (scene?.appState?.viewBackgroundColor as string | undefined) ??
          api.getAppState().viewBackgroundColor
      }
      api.updateScene({
        elements: restoreElements((scene?.elements ?? []) as never, null),
        appState,
        captureUpdate: CaptureUpdateAction.NEVER
      })
      cleanKeyRef.current = sceneKey(api.getSceneElementsIncludingDeleted(), api.getAppState())
    }, [])

    useImperativeHandle(
      ref,
      () => ({
        flushSave: async () => {
          if (debounceRef.current) clearTimeout(debounceRef.current)
          if (conflictRef.current !== null) return
          pendingSceneRef.current = null
          await persist()
        }
      }),
      [persist]
    )

    useEffect(() => {
      return () => {
        if (debounceRef.current) clearTimeout(debounceRef.current)
        const scene = pendingSceneRef.current
        pendingSceneRef.current = null
        if (scene) persistScene(scene).catch((e) => console.error('Falha ao salvar o desenho:', e))
      }
    }, [persistScene])

    useEffect(() => {
      if (!apiRef.current) return
      const s = syncRef.current
      const dirty =
        pendingSceneRef.current !== null ||
        s.inFlight > 0 ||
        s.failed ||
        conflictRef.current !== null
      const action = remoteAction(remote, s.base, s.sent, dirty)
      if (action === 'conflict') {
        conflictRef.current = remote
        setConflict(remote)
      } else if (action === 'reload') {
        s.base = remote
        loadScene(remote)
      }
    }, [remote, loadScene])

    const resolveConflict = useCallback(
      (keepMine: boolean): void => {
        const next = conflictRef.current
        if (next === null) return
        if (debounceRef.current) clearTimeout(debounceRef.current)
        pendingSceneRef.current = null
        const s = syncRef.current
        s.base = next
        s.failed = false
        conflictRef.current = null
        setConflict(null)
        if (keepMine) persist().catch((e) => console.error('Falha ao salvar o desenho:', e))
        else loadScene(next)
      },
      [persist, loadScene]
    )

    return (
      <div style={{ height: '100%', width: '100%', display: 'flex', flexDirection: 'column' }}>
        {conflict !== null && !readOnly && (
          <ExternalChangeAlert
            subject={subject}
            where="daqui"
            reloadLabel="Recarregar"
            onKeep={() => resolveConflict(true)}
            onReload={() => resolveConflict(false)}
            style={{ margin: '12px 20px' }}
          />
        )}
        <div style={{ flex: 1, minHeight: 0 }}>
          <Excalidraw
            excalidrawAPI={(api) => {
              apiRef.current = api
            }}
            initialData={
              stored
                ? { elements: stored.elements as never, appState: stored.appState as never }
                : null
            }
            onChange={handleChange}
            viewModeEnabled={readOnly}
            langCode="pt-BR"
            theme={mode}
          />
        </div>
      </div>
    )
  }
)
