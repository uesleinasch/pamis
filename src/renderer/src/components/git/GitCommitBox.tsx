import { Button, Input, Tooltip } from 'antd'
import { Check } from 'lucide-react'
import { commitBlock } from './gitView'

interface GitCommitBoxProps {
  value: string
  onChange: (value: string) => void
  stagedCount: number
  busy: boolean
  onCommit: () => void
}

export function GitCommitBox({
  value,
  onChange,
  stagedCount,
  busy,
  onCommit
}: GitCommitBoxProps): React.JSX.Element {
  const block = commitBlock(stagedCount, value)
  const commit = (): void => {
    if (!block && !busy) onCommit()
  }
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
        padding: '8px 12px',
        borderBottom: '1px solid var(--ant-color-border-secondary)'
      }}
    >
      <Input.TextArea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoSize={{ minRows: 1, maxRows: 4 }}
        placeholder="Mensagem do commit (Ctrl+Enter confirma)"
        aria-label="Mensagem do commit"
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault()
            commit()
          }
        }}
      />
      <Tooltip title={block}>
        <Button
          type="primary"
          block
          icon={<Check size={16} strokeWidth={1.75} aria-hidden />}
          disabled={!!block}
          loading={busy}
          onClick={commit}
        >
          Commit
        </Button>
      </Tooltip>
    </div>
  )
}
