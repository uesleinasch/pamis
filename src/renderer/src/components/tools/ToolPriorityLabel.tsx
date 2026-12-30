import type { ToolPriority } from '@shared/recommendedTools'
import { TOOL_ICON, TOOL_PRIORITY_VIEW } from './toolView'

export function ToolPriorityLabel({ priority }: { priority: ToolPriority }): React.JSX.Element {
  const { label, icon: Icon } = TOOL_PRIORITY_VIEW[priority]
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}>
      <Icon {...TOOL_ICON} />
      {label}
    </span>
  )
}
