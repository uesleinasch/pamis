import { theme } from 'antd'
import { TriangleAlert } from 'lucide-react'

export function WorkflowProblem({
  name,
  problem
}: {
  name?: string
  problem: string
}): React.JSX.Element {
  const { token } = theme.useToken()
  return (
    <div style={{ fontSize: 12, color: token.colorWarningText, overflowWrap: 'anywhere' }}>
      <TriangleAlert
        size={12}
        strokeWidth={1.75}
        aria-hidden
        style={{ display: 'inline', verticalAlign: -2 }}
      />{' '}
      {name ? `O time não roda ${name}` : 'O time não roda'}: {problem}. Resolva nas opções do
      workflow.
    </div>
  )
}
