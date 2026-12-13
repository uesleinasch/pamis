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
import { useEditor, EditorContent, type Editor } from '@tiptap/react'
import { useNavigate } from 'react-router-dom'
import type { JSONContent } from '@tiptap/core'
import type { NotesOwner } from '@shared/types'
import { DragHandle } from '@tiptap/extension-drag-handle-react'
import { GripVertical } from 'lucide-react'
import { buildExtensions } from './extensions'
import { BubbleToolbar } from './BubbleToolbar'
import { TableContextMenu } from './TableContextMenu'
import { saveOwnerNotes } from './notesOwner'
import { mentionRoute } from './mention/mentionRoute'
import { rememberSent, remoteAction } from './notesSync'
import { ExternalChangeAlert } from '@renderer/components/workflow/CatalogEditor'
import { useLeaveGuard } from '@renderer/components/workflow/useLeaveGuard'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { registerPendingSave } from './pendingSaves'

export interface TaskNotesEditorHandle {
  flushSave: () => Promise<void>
}

interface TaskNotesEditorProps {
  owner: NotesOwner | null
  save?: (notes: string) => Promise<void>
  placeholder?: string
  label?: string
  initialContent: JSONContent
  onSaved?: (notes: string) => void
  onChange?: () => void
  readOnly?: boolean
}

const DEBOUNCE_MS = 400

interface SyncState {
  base: string | null
  sent: string[]
  inFlight: number
  failed: boolean
}

export const TaskNotesEditor = forwardRef<TaskNotesEditorHandle, TaskNotesEditorProps>(
  function TaskNotesEditor(
    {
      owner,
      save,
      placeholder,
      label = 'Notas',
      initialContent,
      onSaved,
      onChange,
      readOnly = false
    },
    ref
  ) {
    const kind = owner?.kind
    const id = owner?.id
    const saveRef = useRef(save)
    saveRef.current = save
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    const pendingDocRef = useRef<Editor['state']['doc'] | null>(null)
    const onChangeRef = useRef(onChange)
    onChangeRef.current = onChange
    const onSavedRef = useRef(onSaved)
    onSavedRef.current = onSaved
    const navigate = useNavigate()
    const navigateRef = useRef(navigate)
    navigateRef.current = navigate
    const { message } = App.useApp()
    const messageRef = useRef(message)
    messageRef.current = message

    const remote = useMemo(
      () => (kind && id ? JSON.stringify(initialContent) : null),
      [kind, id, initialContent]
    )
    const remoteRef = useRef(remote)
    remoteRef.current = remote
    const syncRef = useRef<SyncState>({ base: remote, sent: [], inFlight: 0, failed: false })
    const conflictRef = useRef<string | null>(null)
    const [conflict, setConflict] = useState<string | null>(null)
    const subject = kind === 'page' ? 'Esta página' : 'Esta nota'
    const leaveTexts = useMemo(
      () => ({
        title: 'Sair sem salvar?',
        text: `${subject} mudou fora daqui e as suas mudanças ainda não foram salvas. Se sair agora, elas se perdem e fica a versão nova. Para guardar as suas, fique e escolha Manter as minhas no aviso.`
      }),
      [subject]
    )
    useLeaveGuard(conflict !== null, leaveTexts)

    const writeNotes = useCallback(
      (notes: string): Promise<void> => {
        if (saveRef.current) return saveRef.current(notes)
        return kind && id ? saveOwnerNotes({ kind, id }, notes) : Promise.resolve()
      },
      [kind, id]
    )

    const commit = useCallback(
      (notes: string): Promise<void> => {
        if (conflictRef.current !== null) return Promise.resolve()
        const s = syncRef.current
        s.sent = rememberSent(s.sent, notes)
        s.inFlight++
        return writeNotes(notes).then(
          () => {
            s.inFlight--
            s.failed = false
            s.base = notes
            onSavedRef.current?.(notes)
          },
          (e: unknown) => {
            s.inFlight--
            s.failed = true
            console.error('Falha ao salvar notas:', e)
            if (!saveRef.current) {
              messageRef.current.error({
                key: 'notes-save',
                content: `As notas não foram salvas: ${errorMessage(e)}`
              })
            }
            throw e
          }
        )
      },
      [writeNotes]
    )
    const commitRef = useRef(commit)
    commitRef.current = commit

    const editor = useEditor(
      {
        extensions: buildExtensions(kind && id ? { kind, id } : null, placeholder),
        content: initialContent,
        editable: !readOnly,
        editorProps: {
          attributes: {
            class: 'notes-editor-content p-5 min-h-[200px] focus:outline-none',
            role: 'textbox',
            'aria-multiline': 'true',
            'aria-label': label
          },
          handleClickOn: (view, _pos, node) => {
            if (node.type.name !== 'mention') return false
            const route = mentionRoute(node.attrs.entityType, node.attrs.id)
            if (!route) return false
            if (!view.editable) {
              navigateRef.current(route)
              return true
            }
            if (debounceRef.current) clearTimeout(debounceRef.current)
            pendingDocRef.current = null
            const notes = JSON.stringify(view.state.doc.toJSON())
            commitRef
              .current(notes)
              .catch(() => undefined)
              .finally(() => navigateRef.current(route))
            return true
          },
          handleDOMEvents: {
            // o ProseMirror reescreve no DOM, num timer, a seleção do clique/foco; o Chromium atende
            // tecla antes de timer, então lê a seleção nova já no keyup (domObserver é interno)
            keyup: (view) => {
              ;(view as unknown as { domObserver: { flush: () => void } }).domObserver.flush()
              return false
            }
          }
        },
        onUpdate: ({ editor }) => {
          onChangeRef.current?.()
          if (debounceRef.current) clearTimeout(debounceRef.current)
          pendingDocRef.current = editor.state.doc
          debounceRef.current = setTimeout(() => {
            if (conflictRef.current !== null) return
            pendingDocRef.current = null
            commitRef.current(JSON.stringify(editor.getJSON())).catch(() => undefined)
          }, DEBOUNCE_MS)
        }
      },
      [kind, id]
    )

    const persist = useCallback(async (): Promise<void> => {
      if (!editor) return
      await commit(JSON.stringify(editor.getJSON()))
    }, [editor, commit])

    useImperativeHandle(
      ref,
      () => ({
        flushSave: async () => {
          if (readOnly) return
          if (debounceRef.current) clearTimeout(debounceRef.current)
          if (conflictRef.current !== null) return
          pendingDocRef.current = null
          await persist()
        }
      }),
      [persist, readOnly]
    )

    // Grava a edição pendente a partir do documento guardado: ao trocar de dono ou sair da tela, a
    // instância do editor já pode ter sido destruída e getJSON() falharia.
    const savePending = useCallback(async (): Promise<void> => {
      if (debounceRef.current) clearTimeout(debounceRef.current)
      const doc = pendingDocRef.current
      pendingDocRef.current = null
      if (!doc) return
      await commit(JSON.stringify(doc.toJSON()))
    }, [commit])

    useEffect(() => {
      syncRef.current = { base: remoteRef.current, sent: [], inFlight: 0, failed: false }
      conflictRef.current = null
      setConflict(null)
    }, [kind, id])

    useEffect(() => {
      if (!editor || remote === null) return
      const s = syncRef.current
      const dirty =
        pendingDocRef.current !== null || s.inFlight > 0 || s.failed || conflictRef.current !== null
      const action = remoteAction(remote, s.base, s.sent, dirty)
      if (action === 'conflict') {
        conflictRef.current = remote
        setConflict(remote)
      } else if (action === 'reload') {
        s.base = remote
        editor.commands.setContent(JSON.parse(remote), { emitUpdate: false })
      }
    }, [editor, remote])

    const resolveConflict = useCallback(
      (keepMine: boolean): void => {
        const next = conflictRef.current
        if (!editor || next === null) return
        if (debounceRef.current) clearTimeout(debounceRef.current)
        pendingDocRef.current = null
        const s = syncRef.current
        s.base = next
        s.failed = false
        conflictRef.current = null
        setConflict(null)
        if (keepMine) commit(JSON.stringify(editor.getJSON())).catch(() => undefined)
        else editor.commands.setContent(JSON.parse(next), { emitUpdate: false })
      },
      [editor, commit]
    )

    useEffect(() => {
      const unregister = registerPendingSave(savePending)
      return () => {
        unregister()
        savePending().catch(() => undefined)
      }
    }, [savePending])

    useEffect(() => {
      if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly, false)
    }, [editor, readOnly])

    if (readOnly) return <EditorContent editor={editor} />

    return (
      <div>
        {conflict !== null && (
          <ExternalChangeAlert
            subject={subject}
            where="daqui"
            reloadLabel="Recarregar"
            onKeep={() => resolveConflict(true)}
            onReload={() => resolveConflict(false)}
            style={{ margin: '12px 20px 0' }}
          />
        )}
        <BubbleToolbar editor={editor} />
        <TableContextMenu editor={editor} />
        {editor && (
          <DragHandle editor={editor}>
            <div className="ct-tool" style={{ cursor: 'grab', padding: 2 }}>
              <GripVertical size={16} />
            </div>
          </DragHandle>
        )}
        <EditorContent editor={editor} />
      </div>
    )
  }
)
