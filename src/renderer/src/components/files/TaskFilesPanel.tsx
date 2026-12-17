import { useEffect, useRef, useState } from 'react'
import { App, Button, Empty, Flex, Spin, theme } from 'antd'
import { ArrowLeft, FolderOpen, RotateCcw } from 'lucide-react'
import { entryNameError, type FileEntry, type FilesFailure } from '@shared/filesTypes'
import { useTaskFiles } from '@renderer/hooks/useTaskFiles'
import { usePaneWidth } from '@renderer/hooks/usePaneWidth'
import { usePersistedState } from '@renderer/hooks/usePersistedState'
import { useTaskDirPick } from '@renderer/components/tasks/useTaskDirConfirm'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useLeaveGuard, type LeaveTexts } from '@renderer/components/workflow/useLeaveGuard'
import { FileTree, type FileEdit } from './FileTree'
import { FileViewer } from './FileViewer'
import {
  DEFAULT_TREE_WIDTH,
  TREE_DIVIDER_WIDTH,
  dropPaths,
  isUnder,
  movePath,
  movePaths,
  treeWidth,
  type FileDraft,
  type FileView
} from './filesView'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const STACK_BELOW = 720
const TREE_STEP = 16
const WRITE_DENIED = 'Sem permissão para mudar esta pasta.'
const LEAVE_TEXTS: LeaveTexts = {
  title: 'Sair sem salvar o diagrama?',
  text: 'As mudanças no diagrama ainda não foram salvas. Se sair agora, elas se perdem.'
}

interface TaskFilesPanelProps {
  taskId: number
  dir: string | null
  active: boolean
  onWorkingDirChange: () => Promise<void>
  onWritten: () => void
}

function failureText(failure: FilesFailure): string {
  switch (failure.reason) {
    case 'denied':
      return WRITE_DENIED
    case 'exists':
      return 'Já existe um item com esse nome.'
    case 'invalid-name':
      return 'Esse nome não pode ser usado.'
    case 'missing':
      return 'Este item não existe mais.'
    case 'too-big':
      return 'Arquivo maior que 1 MB.'
    default:
      return failure.message ?? 'Não deu para concluir.'
  }
}

function deleteText(entry: FileEntry, count: { count: number; more: boolean } | null): string {
  if (entry.kind === 'link') {
    return 'Só o link sai da pasta de trabalho; o destino continua onde está. Não dá para desfazer.'
  }
  if (entry.kind !== 'dir') return 'O arquivo sai da pasta de trabalho. Não dá para desfazer.'
  if (count?.more) {
    return 'A pasta e mais de 5000 itens dentro dela saem da pasta de trabalho. Não dá para desfazer.'
  }
  const n = count?.count ?? 0
  if (n === 0) return 'A pasta vazia sai da pasta de trabalho. Não dá para desfazer.'
  const inside = n === 1 ? 'o item dentro dela saem' : `os ${n} itens dentro dela saem`
  return `A pasta e ${inside} da pasta de trabalho. Não dá para desfazer.`
}

interface FilesSplitProps {
  paneWidth: number
  tree: React.ReactNode
  viewer: React.ReactNode
}

function FilesSplit({ paneWidth, tree, viewer }: FilesSplitProps): React.JSX.Element {
  const [chosen, setChosen] = usePersistedState('pamis:filesTreeWidth', DEFAULT_TREE_WIDTH)
  const [dragged, setDragged] = useState<number | null>(null)
  const grab = useRef<{ x: number; width: number } | null>(null)
  const { width, min, max } = treeWidth(dragged ?? chosen, paneWidth)

  const widthAt = (x: number): number => {
    const from = grab.current
    return from ? treeWidth(from.width + x - from.x, paneWidth).width : width
  }

  return (
    <div
      className="ct-gitpane"
      style={{ '--ct-files-tree-width': `${width}px` } as React.CSSProperties}
    >
      {tree}
      <div
        className="ct-files-divider"
        style={{ width: TREE_DIVIDER_WIDTH }}
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-label="Largura da lista de arquivos"
        aria-valuenow={width}
        aria-valuemin={min}
        aria-valuemax={max}
        title="Arraste para mudar a largura. Clique duas vezes para voltar ao padrão."
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.currentTarget.setPointerCapture(event.pointerId)
          grab.current = { x: event.clientX, width }
        }}
        onPointerMove={(event) => {
          if (grab.current) setDragged(widthAt(event.clientX))
        }}
        onPointerUp={(event) => {
          const next = widthAt(event.clientX)
          if (grab.current && next !== grab.current.width) setChosen(next)
        }}
        onLostPointerCapture={() => {
          grab.current = null
          setDragged(null)
        }}
        onDoubleClick={() => setChosen(DEFAULT_TREE_WIDTH)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
          event.preventDefault()
          const step = event.key === 'ArrowLeft' ? -TREE_STEP : TREE_STEP
          const next = treeWidth(width + step, paneWidth).width
          if (next !== width) setChosen(next)
        }}
      />
      <div className="ct-gitpane-main">{viewer}</div>
    </div>
  )
}

export function TaskFilesPanel({
  taskId,
  dir,
  active,
  onWorkingDirChange,
  onWritten
}: TaskFilesPanelProps): React.JSX.Element {
  const { message, modal } = App.useApp()
  const { token } = theme.useToken()
  const files = useTaskFiles(taskId, dir, active)
  const pickDir = useTaskDirPick()
  const [ref, width] = usePaneWidth()
  const [expanded, setExpanded] = useState<string[]>([])
  const [edit, setEdit] = useState<FileEdit | null>(null)
  const [drafts, setDrafts] = useState<Record<string, FileDraft>>({})
  const [views, setViews] = useState<Record<string, FileView>>({})
  const [saving, setSaving] = useState(false)
  const stack = width < STACK_BELOW
  const open = files.file
  const selected = open?.path ?? null
  const { reload } = files

  useLeaveGuard(Object.keys(drafts).length > 0, LEAVE_TEXTS)

  useEffect(() => {
    const result = open?.result
    if (!open || !result) return
    setDrafts((current) => {
      const draft = current[open.path]
      if (!draft || draft.base === null || draft.conflict) return current
      const conflict =
        !result.ok && result.reason === 'missing'
          ? 'deleted'
          : result.ok && result.kind === 'text' && result.mtimeMs !== draft.base
            ? 'changed'
            : undefined
      return conflict ? { ...current, [open.path]: { ...draft, conflict } } : current
    })
  }, [open])

  const afterWrite = async (): Promise<void> => {
    await reload()
    onWritten()
  }

  const chooseDir = async (): Promise<void> => {
    try {
      if (await pickDir(taskId, dir)) await onWorkingDirChange()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const loadDir = async (path: string): Promise<void> => {
    try {
      await files.loadDir(path)
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const startNew = (mode: 'file' | 'dir', parent: string): void => {
    if (parent && !expanded.includes(parent)) setExpanded([...expanded, parent])
    setEdit({ mode, parent, value: '', error: null })
  }

  const commitEdit = async (): Promise<void> => {
    if (!edit) return
    const name = edit.value.trim()
    if (!name) {
      setEdit(null)
      return
    }
    const nameError = entryNameError(name)
    if (nameError) {
      setEdit({
        ...edit,
        error: nameError === 'slash' ? 'O nome não pode ter /.' : 'Esse nome não pode ser usado.'
      })
      return
    }
    try {
      const from = edit.mode === 'rename' ? (edit.path as string) : null
      const result = from
        ? await window.api.filesRename(taskId, { path: from, name })
        : await window.api.filesCreate(taskId, {
            parent: edit.parent,
            name,
            kind: edit.mode === 'dir' ? 'dir' : 'file'
          })
      if (!result.ok) {
        if (result.reason === 'exists' || result.reason === 'invalid-name') {
          setEdit({ ...edit, error: failureText(result) })
        } else message.error(failureText(result))
        return
      }
      setEdit(null)
      if (from) {
        setDrafts((d) => movePaths(d, from, result.path))
        setViews((v) => movePaths(v, from, result.path))
        setExpanded((keys) => keys.map((k) => movePath(k, from, result.path)))
        if (selected && isUnder(selected, from))
          files.openFile(movePath(selected, from, result.path))
      } else if (edit.mode === 'dir') {
        setExpanded((keys) => [...keys, result.path])
      } else {
        files.openFile(result.path)
      }
      await afterWrite()
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const askDelete = async (entry: FileEntry): Promise<void> => {
    let count: { count: number; more: boolean } | null = null
    if (entry.kind === 'dir') {
      try {
        const result = await window.api.filesCount(taskId, entry.path)
        if (result.ok) count = result
      } catch {
        count = null
      }
    }
    const what = entry.kind === 'dir' ? 'a pasta' : entry.kind === 'link' ? 'o link' : 'o arquivo'
    modal.confirm({
      title: <span style={{ overflowWrap: 'anywhere' }}>{`Excluir ${what} "${entry.name}"?`}</span>,
      content: deleteText(entry, count),
      okText: 'Excluir',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: async () => {
        try {
          const result = await window.api.filesDelete(taskId, entry.path)
          if (!result.ok && result.reason !== 'missing') {
            message.error(failureText(result))
            return
          }
          setDrafts((d) => dropPaths(d, entry.path))
          setViews((v) => dropPaths(v, entry.path))
          setExpanded((keys) => keys.filter((k) => !isUnder(k, entry.path)))
          if (selected && isUnder(selected, entry.path)) files.openFile(null)
          message.success(
            entry.kind === 'dir'
              ? 'Pasta excluída.'
              : entry.kind === 'link'
                ? 'Link excluído.'
                : 'Arquivo excluído.'
          )
          await afterWrite()
        } catch (error) {
          message.error(errorMessage(error))
        }
      }
    })
  }

  const show = (path: string): void => {
    window.api.filesShow(taskId, path).then(
      (result) => !result.ok && message.error(failureText(result)),
      (error: unknown) => message.error(errorMessage(error))
    )
  }

  const onCode = (path: string, text: string): void => {
    const result = open?.result
    setDrafts((current) => {
      const draft = current[path]
      const disk = result?.ok && result.kind === 'text' ? result : null
      const orig = draft?.orig ?? disk?.text ?? ''
      const base = draft ? draft.base : (disk?.mtimeMs ?? null)
      if (text === orig && draft && !draft.conflict && draft.base !== null) {
        const next = { ...current }
        delete next[path]
        return next
      }
      return { ...current, [path]: { text, orig, base, conflict: draft?.conflict } }
    })
  }

  const save = async (path: string, view: FileView): Promise<void> => {
    const draft = drafts[path]
    if (!draft || saving) return
    setSaving(true)
    try {
      const result = await window.api.filesWrite(taskId, {
        path,
        text: draft.text,
        base: draft.base
      })
      if (result.ok) {
        setViews((v) => ({ ...v, [path]: view }))
        setDrafts((d) => {
          const next = { ...d }
          delete next[path]
          return next
        })
        message.success('Arquivo salvo.')
        await afterWrite()
      } else if (result.reason === 'changed' || result.reason === 'missing') {
        const conflict = result.reason === 'changed' ? 'changed' : 'deleted'
        setDrafts((d) => ({ ...d, [path]: { ...draft, conflict } }))
      } else {
        message.error(failureText(result))
      }
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  const keepMine = (path: string): void =>
    setDrafts((d) => ({ ...d, [path]: { ...d[path], base: null, conflict: undefined } }))

  const loadNew = (path: string): void => {
    setDrafts((d) => {
      const next = { ...d }
      delete next[path]
      return next
    })
    void reload()
  }

  const root = files.dirs['']
  const emptyState = (text: string, extra: React.ReactNode, showDir: boolean): React.ReactNode => (
    <div className="ct-gitpane-empty">
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={
          <Flex vertical gap={4} align="center">
            <span>{text}</span>
            {showDir && dir && (
              <span
                className="ct-git-mono"
                style={{ fontSize: 12, color: token.colorTextSecondary, overflowWrap: 'anywhere' }}
              >
                {dir}
              </span>
            )}
          </Flex>
        }
      >
        {extra}
      </Empty>
    </div>
  )
  const chooseButton = (
    <Button icon={<FolderOpen {...ICON} />} onClick={() => void chooseDir()}>
      Escolher pasta
    </Button>
  )

  let content: React.ReactNode
  if (!dir || (root && !root.ok && root.reason === 'no-dir')) {
    content = emptyState('Esta tarefa não tem pasta de trabalho.', chooseButton, false)
  } else if (root && !root.ok && root.reason === 'dir-missing') {
    content = emptyState('A pasta de trabalho não existe mais.', chooseButton, true)
  } else if (files.error !== undefined || (root && !root.ok)) {
    content = emptyState(
      'Não deu para ler a pasta de trabalho.',
      <Button icon={<RotateCcw {...ICON} />} onClick={() => void reload()}>
        Tentar de novo
      </Button>,
      false
    )
  } else if (!root) {
    content = (
      <div className="ct-gitpane-empty">
        <Spin />
      </div>
    )
  } else {
    const back = stack ? (
      <Button
        size="small"
        type="text"
        icon={<ArrowLeft {...ICON} />}
        onClick={() => files.openFile(null)}
        style={{ flex: 'none' }}
      >
        Arquivos
      </Button>
    ) : null
    const viewer = open ? (
      <FileViewer
        key={open.path}
        path={open.path}
        result={open.result}
        draft={drafts[open.path]}
        view={views[open.path]}
        saving={saving}
        back={back}
        onView={(view) => setViews((v) => ({ ...v, [open.path]: view }))}
        onCode={(text) => onCode(open.path, text)}
        onSave={(view) => void save(open.path, view)}
        onKeep={() => keepMine(open.path)}
        onLoadNew={() => loadNew(open.path)}
        onShow={() => show(open.path)}
      />
    ) : (
      <div className="ct-gitpane-empty">
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Escolha um arquivo para abrir." />
      </div>
    )
    const tree = (
      <FileTree
        dir={dir}
        dirs={files.dirs}
        busy={files.busy}
        selected={selected}
        expanded={expanded}
        edit={edit}
        onExpand={setExpanded}
        onSelect={files.openFile}
        onLoad={loadDir}
        onEdit={setEdit}
        onCommit={() => void commitEdit()}
        onNew={startNew}
        onDelete={(entry) => void askDelete(entry)}
        onShow={show}
        onRefresh={() => void reload()}
      />
    )
    content = stack ? (
      open ? (
        viewer
      ) : (
        tree
      )
    ) : (
      <FilesSplit paneWidth={width} tree={tree} viewer={viewer} />
    )
  }

  return (
    <div ref={ref} className={'ct-gitpane' + (stack ? ' stack' : '')}>
      {content}
    </div>
  )
}
