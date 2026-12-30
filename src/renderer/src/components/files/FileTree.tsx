import { Button, Dropdown, Empty, Input, Tooltip, Tree, theme, type MenuProps } from 'antd'
import {
  Ellipsis,
  File,
  FileCode,
  FilePlus,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  RefreshCw,
  Trash2,
  PenTool,
  Workflow
} from 'lucide-react'
import type { FileEntry, FilesListResult } from '@shared/filesTypes'
import { fileKind, toTreeData, type FileNode } from './filesView'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const KIND_ICON = { md: FileText, mmd: Workflow, draw: PenTool, text: FileCode, bin: File } as const

export interface FileEdit {
  mode: 'file' | 'dir' | 'rename'
  parent: string
  path?: string
  value: string
  error: string | null
}

interface FileTreeProps {
  dir: string
  dirs: Record<string, FilesListResult>
  busy: boolean
  selected: string | null
  expanded: string[]
  edit: FileEdit | null
  onExpand: (keys: string[]) => void
  onSelect: (path: string) => void
  onLoad: (path: string) => Promise<void>
  onEdit: (edit: FileEdit | null) => void
  onCommit: () => void
  onNew: (mode: 'file' | 'dir', parent: string) => void
  onDelete: (entry: FileEntry) => void
  onShow: (path: string) => void
  onRefresh: () => void
}

function nameOf(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

export function FileTree({
  dir,
  dirs,
  busy,
  selected,
  expanded,
  edit,
  onExpand,
  onSelect,
  onLoad,
  onEdit,
  onCommit,
  onNew,
  onDelete,
  onShow,
  onRefresh
}: FileTreeProps): React.JSX.Element {
  const { token } = theme.useToken()
  const pendingIn = edit && edit.mode !== 'rename' ? edit.parent : null
  const nodes = toTreeData(dirs, '', pendingIn)
  const targetDir = selected ? selected.slice(0, Math.max(0, selected.lastIndexOf('/'))) : ''
  const startRename = (path: string): void =>
    onEdit({ mode: 'rename', parent: '', path, value: nameOf(path), error: null })

  const menuFor = (entry: FileEntry): MenuProps => {
    const isDir = entry.kind === 'dir'
    const items: MenuProps['items'] = [
      ...(isDir
        ? [
            { key: 'file', icon: <FilePlus {...ICON} />, label: 'Novo arquivo aqui' },
            { key: 'dir', icon: <FolderPlus {...ICON} />, label: 'Nova pasta aqui' }
          ]
        : []),
      { key: 'rename', icon: <Pencil {...ICON} />, label: 'Renomear', extra: 'F2' },
      ...(isDir
        ? []
        : [{ key: 'show', icon: <FolderOpen {...ICON} />, label: 'Mostrar na pasta' }]),
      { type: 'divider' as const },
      {
        key: 'delete',
        icon: <Trash2 {...ICON} />,
        danger: true,
        label: isDir
          ? 'Excluir pasta…'
          : entry.kind === 'link'
            ? 'Excluir link…'
            : 'Excluir arquivo…'
      }
    ]
    return {
      items,
      onClick: ({ key, domEvent }) => {
        domEvent.stopPropagation()
        if (key === 'file' || key === 'dir') onNew(key, entry.path)
        if (key === 'rename') startRename(entry.path)
        if (key === 'show') onShow(entry.path)
        if (key === 'delete') onDelete(entry)
      }
    }
  }

  const editInput = (current: FileEdit): React.ReactNode => (
    <div
      style={{ width: '100%', minWidth: 0, padding: '2px 0', whiteSpace: 'normal' }}
      onClick={(event) => event.stopPropagation()}
    >
      <Input
        size="small"
        autoFocus
        value={current.value}
        status={current.error ? 'error' : undefined}
        placeholder={current.mode === 'dir' ? 'Nome da pasta' : 'Nome do arquivo'}
        aria-label={
          current.mode === 'rename'
            ? 'Novo nome'
            : current.mode === 'dir'
              ? 'Nome da pasta'
              : 'Nome do arquivo'
        }
        aria-invalid={current.error ? true : undefined}
        onChange={(event) => onEdit({ ...current, value: event.target.value, error: null })}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.key === 'Enter') onCommit()
          if (event.key === 'Escape') onEdit(null)
        }}
      />
      {current.error && (
        <div
          role="alert"
          style={{ fontSize: 12, color: token.colorError, marginTop: 2, overflowWrap: 'anywhere' }}
        >
          {current.error}
        </div>
      )}
    </div>
  )

  const renderTitle = (node: FileNode): React.ReactNode => {
    if (node.note) {
      return (
        <span
          style={{
            display: 'block',
            fontSize: 12,
            color: token.colorTextSecondary,
            whiteSpace: 'normal',
            overflowWrap: 'anywhere'
          }}
        >
          {node.note === 'denied'
            ? 'Sem permissão para ler esta pasta.'
            : 'Mostrando os primeiros 2000 itens.'}
        </span>
      )
    }
    if (edit && (node.pending || (edit.mode === 'rename' && edit.path === node.key))) {
      return editInput(edit)
    }
    const entry = node.entry as FileEntry
    const name = entry.name
    const kind = fileKind(entry)
    const Icon =
      kind === 'dir' ? (expanded.includes(entry.path) ? FolderOpen : Folder) : KIND_ICON[kind]
    return (
      <Dropdown menu={menuFor(entry)} trigger={['contextMenu']}>
        <div className={selected === entry.path ? 'ct-nb-node on' : 'ct-nb-node'}>
          <span style={{ color: token.colorTextTertiary, display: 'inline-flex', flex: 'none' }}>
            <Icon {...ICON} />
          </span>
          <span className="ct-ellipsis" style={{ flex: 1 }} title={name}>
            {name}
          </span>
          <span className="ct-nb-act">
            <Dropdown menu={menuFor(entry)} trigger={['click']} placement="bottomRight">
              <Button
                size="small"
                type="text"
                aria-label={`Ações de ${name}`}
                icon={<Ellipsis {...ICON} />}
                onClick={(event) => event.stopPropagation()}
              />
            </Dropdown>
          </span>
        </div>
      </Dropdown>
    )
  }

  return (
    <div className="ct-gitpane-list">
      <div className="ct-git-panebar">
        <span
          className="ct-git-mono ct-ellipsis"
          style={{ flex: '1 1 0', fontSize: 12, color: token.colorTextSecondary }}
          title={dir}
        >
          {dir}
        </span>
        <Tooltip title="Novo arquivo">
          <Button
            size="small"
            type="text"
            aria-label="Novo arquivo"
            icon={<FilePlus {...ICON} />}
            onClick={() => onNew('file', targetDir)}
            style={{ flex: 'none' }}
          />
        </Tooltip>
        <Tooltip title="Nova pasta">
          <Button
            size="small"
            type="text"
            aria-label="Nova pasta"
            icon={<FolderPlus {...ICON} />}
            onClick={() => onNew('dir', targetDir)}
            style={{ flex: 'none' }}
          />
        </Tooltip>
        <Tooltip title="Atualizar">
          <Button
            size="small"
            type="text"
            aria-label="Atualizar"
            icon={<RefreshCw {...ICON} className={busy ? 'animate-spin' : undefined} />}
            onClick={onRefresh}
            style={{ flex: 'none' }}
          />
        </Tooltip>
      </div>
      <div
        style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '6px 4px' }}
        onKeyDown={(event) => {
          if (event.key === 'F2' && selected && !edit) {
            event.preventDefault()
            startRename(selected)
          }
        }}
      >
        {nodes.length === 0 ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nenhum arquivo nesta pasta." />
        ) : (
          <Tree<FileNode>
            blockNode
            showLine
            treeData={nodes}
            titleRender={renderTitle}
            loadData={(node) => onLoad(String(node.key))}
            loadedKeys={Object.keys(dirs)}
            selectedKeys={selected ? [selected] : []}
            expandedKeys={expanded}
            onExpand={(keys) => onExpand(keys.map(String))}
            onSelect={(_, { node }) => {
              const entry = node.entry
              if (!entry) return
              if (entry.kind !== 'dir') onSelect(entry.path)
              else
                onExpand(
                  expanded.includes(entry.path)
                    ? expanded.filter((k) => k !== entry.path)
                    : [...expanded, entry.path]
                )
            }}
          />
        )}
      </div>
    </div>
  )
}
