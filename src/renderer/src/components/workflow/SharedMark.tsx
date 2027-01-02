import { Tooltip } from 'antd'
import { Share2 } from 'lucide-react'
import type { Workflow } from '@shared/types'
import { sharedMark } from './sharedWorkflow'

export function SharedMark({
  workflow,
  teams
}: {
  workflow: Pick<Workflow, 'team_id' | 'shared_with'>
  teams: readonly { id: number; name: string }[]
}): React.JSX.Element | null {
  const mark = sharedMark(workflow, teams)
  if (!mark) return null
  return (
    <div style={{ display: 'flex', minWidth: 0 }}>
      <Tooltip title={mark.hint}>
        <span className="ct-ellipsis ct-wf-shared">
          <Share2
            size={12}
            strokeWidth={1.75}
            aria-hidden
            style={{ display: 'inline', verticalAlign: -2 }}
          />{' '}
          {mark.text}
        </span>
      </Tooltip>
    </div>
  )
}
