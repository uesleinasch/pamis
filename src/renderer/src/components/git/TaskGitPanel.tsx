import { useEffect, useState } from 'react'
import { Alert, App, Button, Empty, Flex, Spin, theme } from 'antd'
import { ArrowLeft, FolderOpen, RotateCcw, SquareTerminal, TriangleAlert } from 'lucide-react'
import type { GitFile, GitOpResult, GitStatusResult } from '@shared/gitTypes'
import type { LiveLoad } from '@renderer/hooks/useLiveLoad'
import { useGitActions } from '@renderer/hooks/useGitActions'
import { usePaneWidth } from '@renderer/hooks/usePaneWidth'
import { useTaskDirPick } from '@renderer/components/tasks/useTaskDirConfirm'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useTerminalStore } from '@renderer/stores/terminalStore'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { PALETTE } from '@renderer/theme/tokens'
import { diffLineBg } from '@renderer/theme/semantic'
import { GitBar } from './GitBar'
import { GitCommitBox } from './GitCommitBox'
import { GitDiffView } from './GitDiffView'
import { GitFileList } from './GitFileList'
import { GitOpAlert } from './GitOpAlert'
import {
  STAGE_FAILED,
  commitOutcome,
  emptyView,
  fileKey,
  nextSelection,
  opAlert,
  opNotice,
  type GitAlertView,
  type GitSyncOp
} from './gitView'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const STACK_BELOW = 720

interface TaskGitPanelProps {
  taskId: number
  dir: string | null
  active: boolean
  git: LiveLoad<GitStatusResult>
  onWorkingDirChange: () => Promise<void>
}

export function TaskGitPanel({
  taskId,
  dir,
  active,
  git,
  onWorkingDirChange
}: TaskGitPanelProps): React.JSX.Element {
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const actions = useGitActions(taskId, git.mutate)
  const pickDir = useTaskDirPick()
  const [ref, width] = usePaneWidth()
  const [selected, setSelected] = useState<string | null>(null)
  const [commitText, setCommitText] = useState('')
  const [op, setOp] = useState<GitSyncOp | null>(null)
  const [alert, setAlert] = useState<{ op: GitSyncOp; view: GitAlertView } | null>(null)
  const [commitAlert, setCommitAlert] = useState<GitAlertView | null>(null)
  const { mutate } = git

  useEffect(() => {
    if (!active) return
    let alive = true
    window.api.gitFetch(taskId, { auto: true }).then(
      (result) => alive && result.status && mutate(result.status),
      () => undefined
    )
    return () => {
      alive = false
    }
  }, [active, taskId, mutate])

  const status = git.data
  const files = status?.ok ? status.files : []
  const selection = nextSelection(files, selected)
  const file = files.find((f) => fileKey(f) === selection)
  const stack = width < STACK_BELOW

  const openTerminal = (): void => {
    useTerminalStore
      .getState()
      .showFor({ kind: 'task', id: taskId })
      .catch((error) => message.error(errorMessage(error)))
  }

  const chooseDir = async (): Promise<void> => {
    try {
      if (await pickDir(taskId, dir)) {
        await onWorkingDirChange()
        git.reload()
      }
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const toggle = async (list: GitFile[] | null, stage: boolean): Promise<void> => {
    try {
      const result = await (stage ? actions.stage(list) : actions.unstage(list))
      if (result && !result.ok) message.error(STAGE_FAILED)
    } catch {
      message.error(STAGE_FAILED)
    }
  }

  const commit = async (): Promise<void> => {
    let result: GitOpResult | null
    try {
      result = await actions.commit(commitText)
    } catch (error) {
      setCommitAlert({
        title: 'O commit falhou.',
        text: 'O git devolveu um erro. Veja os Detalhes; a mensagem e as alterações continuam aqui.',
        terminal: true,
        output: errorMessage(error)
      })
      return
    }
    if (!result) return
    const outcome = commitOutcome(result)
    if (outcome.kind === 'done') {
      setCommitText('')
      setCommitAlert(null)
      message.success(
        <span>
          Commit <span className="ct-git-mono">{outcome.hash}</span> criado.
        </span>
      )
    } else if (outcome.kind === 'message') {
      message.error(outcome.text)
    } else {
      setCommitAlert(outcome.view)
    }
  }

  const sync = async (which: GitSyncOp): Promise<void> => {
    setOp(which)
    try {
      const result = await actions[which]()
      if (!result) return
      if (result.ok) {
        if (which !== 'fetch' || alert?.op === 'fetch') setAlert(null)
        const notice = opNotice(which, result)
        message[notice.type](notice.text)
      } else {
        setAlert({ op: which, view: opAlert(which, result) })
      }
    } catch (error) {
      setAlert({
        op: which,
        view: { ...opAlert(which, { ok: false, kind: 'error' }), output: errorMessage(error) }
      })
    } finally {
      setOp(null)
    }
  }

  let content: React.ReactNode
  if (git.error !== undefined || (status && !status.ok)) {
    const view = emptyView(status && !status.ok ? status.reason : 'error')
    const action =
      view.action === 'choose' ? (
        <Button icon={<FolderOpen {...ICON} />} onClick={() => void chooseDir()}>
          Escolher pasta
        </Button>
      ) : view.action === 'terminal' ? (
        <Button icon={<SquareTerminal {...ICON} />} onClick={openTerminal}>
          Abrir terminal
        </Button>
      ) : view.action === 'retry' ? (
        <Button icon={<RotateCcw {...ICON} />} onClick={git.reload}>
          Tentar de novo
        </Button>
      ) : null
    content = (
      <div className="ct-gitpane-empty">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <Flex vertical gap={4} align="center">
              <span>{view.text}</span>
              {view.showDir && dir && (
                <span
                  className="ct-git-mono"
                  style={{
                    fontSize: 12,
                    color: token.colorTextSecondary,
                    overflowWrap: 'anywhere'
                  }}
                >
                  {dir}
                </span>
              )}
            </Flex>
          }
        >
          {action}
        </Empty>
      </div>
    )
  } else if (!status) {
    content = (
      <div className="ct-gitpane-empty">
        <Spin />
      </div>
    )
  } else {
    const stagedCount = files.filter((f) => f.staged).length
    const back = stack ? (
      <Button
        size="small"
        type="text"
        icon={<ArrowLeft {...ICON} />}
        onClick={() => setSelected(null)}
        style={{ flex: 'none' }}
      >
        Alterações
      </Button>
    ) : null
    const diff = file ? (
      <GitDiffView
        taskId={taskId}
        file={file}
        version={status}
        back={back}
        onToggle={() => void toggle([file], !file.staged)}
      />
    ) : (
      <div className="ct-gitpane-empty">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            files.length ? 'Escolha um arquivo para ver o diff.' : 'Sem diff para mostrar.'
          }
        />
      </div>
    )
    const list = (
      <div className="ct-gitpane-list">
        <GitBar status={status} op={op} onRun={(which) => void sync(which)} />
        <div style={{ flex: 1, minHeight: 0, overflow: 'auto', paddingBottom: 8 }}>
          {status.truncated && (
            <div style={{ padding: '8px 12px 0' }}>
              <Alert
                type="warning"
                showIcon
                icon={<TriangleAlert {...ICON} />}
                title="A lista mostra só os primeiros 2000 arquivos alterados. Veja o resto pelo terminal."
              />
            </div>
          )}
          {alert && (
            <GitOpAlert
              view={alert.view}
              onClose={() => setAlert(null)}
              onTerminal={openTerminal}
            />
          )}
          <GitCommitBox
            value={commitText}
            onChange={setCommitText}
            stagedCount={stagedCount}
            busy={actions.busy === 'commit'}
            onCommit={() => void commit()}
          />
          {commitAlert && (
            <GitOpAlert
              view={commitAlert}
              onClose={() => setCommitAlert(null)}
              onTerminal={openTerminal}
            />
          )}
          {files.length === 0 ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nenhuma alteração." />
          ) : (
            <GitFileList
              files={files}
              selected={selection}
              onSelect={setSelected}
              onToggle={(list, stage) => void toggle(list, stage)}
            />
          )}
        </div>
      </div>
    )
    content = stack ? (
      file ? (
        diff
      ) : (
        list
      )
    ) : (
      <>
        {list}
        <div className="ct-gitpane-main">{diff}</div>
      </>
    )
  }

  return (
    <div
      ref={ref}
      className={'ct-gitpane' + (stack ? ' stack' : '')}
      style={
        {
          '--ct-git-selected': PALETTE[mode].primarySoft,
          '--ct-diff-add': diffLineBg(token.colorSuccess, token.colorBgContainer),
          '--ct-diff-del': diffLineBg(token.colorError, token.colorBgContainer)
        } as React.CSSProperties
      }
    >
      {content}
    </div>
  )
}
