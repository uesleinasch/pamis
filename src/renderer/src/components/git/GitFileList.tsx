import { Button, Tooltip } from 'antd'
import { Minus, Plus, TriangleAlert } from 'lucide-react'
import type { GitFile, GitFileStatus } from '@shared/gitTypes'
import { GitPath } from './GitPath'
import { CONFLICT_STAGE, fileKey, splitPath } from './gitView'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const GIT_LETTER: Record<GitFileStatus, string> = {
  M: 'Modified',
  A: 'Added',
  D: 'Deleted',
  U: 'Untracked',
  R: 'Renamed'
}

const conflictSuffix = (file: GitFile): string => (file.conflicted ? ', em conflito' : '')

interface GitFileListProps {
  files: GitFile[]
  selected: string | null
  onSelect: (key: string) => void
  onToggle: (files: GitFile[] | null, stage: boolean) => void
}

export function GitLetter({ file }: { file: GitFile }): React.JSX.Element {
  return (
    <Tooltip
      title={
        (file.from ? `${GIT_LETTER[file.status]} de ${file.from}` : GIT_LETTER[file.status]) +
        conflictSuffix(file)
      }
    >
      <span
        className="ct-git-letter"
        role="img"
        aria-label={GIT_LETTER[file.status] + conflictSuffix(file)}
      >
        {file.status}
      </span>
    </Tooltip>
  )
}

export function GitConflictMark(): React.JSX.Element {
  return (
    <Tooltip title="Em conflito: resolva pelo terminal">
      <span className="ct-git-conflict">
        <TriangleAlert {...ICON} />
      </span>
    </Tooltip>
  )
}

function Row({
  file,
  on,
  onSelect,
  onToggle
}: {
  file: GitFile
  on: boolean
  onSelect: () => void
  onToggle: () => void
}): React.JSX.Element {
  const name = splitPath(file.path)[1]
  const action = file.staged ? 'Unstage' : file.conflicted ? CONFLICT_STAGE : 'Stage'
  const add = file.additions ?? 0
  const del = file.deletions ?? 0
  return (
    <div className={'ct-git-row' + (on ? ' on' : '') + (file.status === 'D' ? ' gone' : '')}>
      <button
        type="button"
        className="ct-git-file"
        aria-current={on ? 'true' : undefined}
        onClick={onSelect}
      >
        <GitPath path={file.path} />
      </button>
      <span className="ct-git-act">
        <Tooltip title={action}>
          <Button
            size="small"
            type="text"
            aria-label={
              (file.staged ? 'Unstage ' : 'Stage ') +
              name +
              (file.conflicted && !file.staged ? ' (marca o conflito como resolvido)' : '')
            }
            icon={file.staged ? <Minus {...ICON} /> : <Plus {...ICON} />}
            onClick={onToggle}
          />
        </Tooltip>
      </span>
      {(add > 0 || del > 0) && (
        <span className="ct-git-stat">
          {add > 0 && <span className="add">+{add}</span>}
          {add > 0 && del > 0 && ' '}
          {del > 0 && <span className="del">−{del}</span>}
        </span>
      )}
      {file.conflicted && <GitConflictMark />}
      <GitLetter file={file} />
    </div>
  )
}

export function GitFileList({
  files,
  selected,
  onSelect,
  onToggle
}: GitFileListProps): React.JSX.Element {
  const staged = files.filter((f) => f.staged)
  const changes = files.filter((f) => !f.staged)

  const group = (label: string, list: GitFile[], isStaged: boolean): React.ReactNode =>
    list.length > 0 && (
      <div role="group" aria-label={label}>
        <div className="ct-git-group">
          <span className="ct-ellipsis" style={{ flex: 1 }}>
            {label}
          </span>
          <Tooltip title={isStaged ? 'Unstage All' : 'Stage All'}>
            <Button
              size="small"
              type="text"
              aria-label={isStaged ? 'Unstage All' : 'Stage All'}
              icon={isStaged ? <Minus {...ICON} /> : <Plus {...ICON} />}
              onClick={() => onToggle(null, !isStaged)}
            />
          </Tooltip>
          <span className="ct-git-mono" style={{ flex: 'none', minWidth: 16, textAlign: 'right' }}>
            {list.length}
          </span>
        </div>
        {list.map((file) => (
          <Row
            key={fileKey(file)}
            file={file}
            on={selected === fileKey(file)}
            onSelect={() => onSelect(fileKey(file))}
            onToggle={() => onToggle([file], !file.staged)}
          />
        ))}
      </div>
    )

  return (
    <>
      {group('Staged Changes', staged, true)}
      {group('Changes', changes, false)}
    </>
  )
}
