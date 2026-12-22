import { Button, Tooltip } from 'antd'
import { ArrowDown, ArrowUp, GitBranch, RefreshCw, Upload } from 'lucide-react'
import type { GitStatus } from '@shared/gitTypes'
import { commitsText, fetchTip, syncBlock, type GitSyncOp } from './gitView'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

interface GitBarProps {
  status: GitStatus
  op: GitSyncOp | null
  onRun: (op: GitSyncOp) => void
}

function Label({ text }: { text: string }): React.JSX.Element {
  return <span className="ct-ellipsis">{text}</span>
}

export function GitBar({ status, op, onRun }: GitBarProps): React.JSX.Element {
  const block = syncBlock(status)
  const other = (mine: GitSyncOp): boolean => op !== null && op !== mine
  const counts = `${commitsText(status.ahead)} para enviar, ${status.behind} para receber`

  const fetchBtn = (
    <Tooltip title={() => fetchTip(status, Date.now())}>
      <Button
        size="small"
        className="ct-git-syncbtn"
        icon={<RefreshCw {...ICON} className={op === 'fetch' ? 'animate-spin' : undefined} />}
        disabled={other('fetch')}
        onClick={() => onRun('fetch')}
      >
        <Label text="Fetch" />
      </Button>
    </Tooltip>
  )

  let pull: React.ReactNode = null
  let push: React.ReactNode
  if (block) {
    pull = (
      <Tooltip title={block}>
        <Button size="small" className="ct-git-syncbtn" icon={<ArrowDown {...ICON} />} disabled>
          <Label text="Pull" />
        </Button>
      </Tooltip>
    )
    push = (
      <Tooltip title={block}>
        <Button size="small" className="ct-git-syncbtn" icon={<ArrowUp {...ICON} />} disabled>
          <Label text="Push" />
        </Button>
      </Tooltip>
    )
  } else if (status.upstream) {
    pull = (
      <Tooltip
        title={
          status.behind
            ? `Receber ${commitsText(status.behind)}`
            : 'Buscar e receber o que houver no remoto'
        }
      >
        <Button
          size="small"
          className="ct-git-syncbtn"
          icon={<ArrowDown {...ICON} />}
          loading={op === 'pull'}
          disabled={other('pull')}
          onClick={() => onRun('pull')}
        >
          <Label text="Pull" />
        </Button>
      </Tooltip>
    )
    push = (
      <Tooltip title={status.ahead ? `Enviar ${commitsText(status.ahead)}` : 'Nada para enviar'}>
        <Button
          size="small"
          className="ct-git-syncbtn"
          icon={<ArrowUp {...ICON} />}
          loading={op === 'push'}
          disabled={op !== 'push' && (!status.ahead || op !== null)}
          onClick={() => onRun('push')}
        >
          <Label text="Push" />
        </Button>
      </Tooltip>
    )
  } else {
    push = (
      <Button
        size="small"
        className="ct-git-syncbtn"
        icon={<Upload {...ICON} />}
        loading={op === 'publish'}
        disabled={other('publish')}
        onClick={() => onRun('publish')}
      >
        <Label text="Publish Branch" />
      </Button>
    )
  }

  return (
    <div className="ct-git-barbox">
      <div className="ct-git-bar">
        <span className="ct-git-branch">
          <GitBranch {...ICON} style={{ flex: 'none', color: 'var(--ant-color-text-tertiary)' }} />
          {status.branch ? (
            <span className="ct-git-mono ct-ellipsis" title={status.branch}>
              {status.branch}
            </span>
          ) : (
            <span className="ct-ellipsis" title={block ?? undefined}>
              {status.head && <span className="ct-git-mono">{status.head} </span>}
              <span style={{ color: 'var(--ant-color-text-secondary)' }}>HEAD solto</span>
            </span>
          )}
        </span>
        {block ? (
          <Tooltip title={block}>
            <span className="ct-git-mono ct-git-counts off">
              <ArrowUp {...ICON} />
              <span aria-hidden="true">–</span>
              <span style={{ width: 4 }} />
              <ArrowDown {...ICON} />
              <span aria-hidden="true">–</span>
              <span className="sr-only">{block}</span>
            </span>
          </Tooltip>
        ) : status.upstream ? (
          <Tooltip title={counts}>
            <span className="ct-git-mono ct-git-counts">
              <ArrowUp {...ICON} />
              <span aria-hidden="true">{status.ahead}</span>
              <span style={{ width: 4 }} />
              <ArrowDown {...ICON} />
              <span aria-hidden="true">{status.behind}</span>
              <span className="sr-only">{counts}</span>
            </span>
          </Tooltip>
        ) : null}
        <span className="ct-git-sync">
          {fetchBtn}
          {pull}
          {push}
        </span>
      </div>
    </div>
  )
}
