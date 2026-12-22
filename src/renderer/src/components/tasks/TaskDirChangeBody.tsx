import { Flex, Typography, theme } from 'antd'
import { RunStateChip } from '@renderer/components/workflow/RunStateChip'
import { groupTaskDirChanges, taskDirChangeText, type TaskDirChangeRow } from './taskDirChanges'

export function TaskDirChangeBody({
  changes,
  what,
  selected = 1
}: {
  changes: TaskDirChangeRow[]
  what: 'pasta' | 'projeto'
  selected?: number
}): React.JSX.Element {
  const { token } = theme.useToken()
  const text = taskDirChangeText(changes, what, selected)
  const many = selected > 1
  const mono = { fontFamily: token.fontFamilyCode, fontVariantNumeric: 'tabular-nums' } as const
  const path = { ...mono, overflowWrap: 'anywhere', minWidth: 0 } as const
  return (
    <Flex vertical gap={12} style={{ minWidth: 0 }}>
      <span>{text.lead}</span>
      {groupTaskDirChanges(changes).map((group) => (
        <div
          key={`${group.from}\n${group.to}`}
          style={{
            display: 'grid',
            gridTemplateColumns: 'auto minmax(0, 1fr)',
            gap: '4px 12px',
            alignItems: 'baseline',
            padding: '10px 12px',
            border: `1px solid ${token.colorBorderSecondary}`,
            borderRadius: token.borderRadius,
            fontSize: 12
          }}
        >
          <Typography.Text type="secondary">De</Typography.Text>
          <span style={path}>{group.from}</span>
          <Typography.Text type="secondary">Para</Typography.Text>
          <span style={{ ...path, fontWeight: 600 }}>{group.to}</span>
          <Flex
            vertical
            gap={6}
            style={{
              gridColumn: '1 / -1',
              marginTop: 6,
              paddingTop: 8,
              borderTop: `1px solid ${token.colorBorderSecondary}`,
              minWidth: 0
            }}
          >
            {group.runs.map((run) => {
              const taskName = many ? run.task_name : undefined
              const label = [run.workflow, run.team, taskName].filter(Boolean).join(' · ')
              return (
                <Flex key={run.run_id} align="center" gap={8} style={{ minWidth: 0 }}>
                  <RunStateChip status="fila" />
                  <span style={mono}>#{run.run_id}</span>
                  <Typography.Text ellipsis={{ tooltip: label }} style={{ flex: 1, minWidth: 0 }}>
                    {run.workflow}
                    {run.team && <Typography.Text type="secondary"> · {run.team}</Typography.Text>}
                    {taskName && <Typography.Text type="secondary"> · {taskName}</Typography.Text>}
                  </Typography.Text>
                </Flex>
              )
            })}
          </Flex>
        </div>
      ))}
      <Typography.Text type="secondary">{text.footer}</Typography.Text>
    </Flex>
  )
}
