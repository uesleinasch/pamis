import { Alert, Button } from 'antd'
import { RotateCcw, TriangleAlert } from 'lucide-react'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

export function LoadErrorAlert({
  title,
  error,
  onRetry,
  style
}: {
  title: string
  error: unknown
  onRetry: () => void
  style?: React.CSSProperties
}): React.JSX.Element {
  return (
    <Alert
      type="warning"
      showIcon
      icon={<TriangleAlert size={16} strokeWidth={1.75} aria-hidden />}
      title={title}
      description={<span style={{ overflowWrap: 'anywhere' }}>{errorMessage(error)}</span>}
      action={
        <Button
          size="small"
          icon={<RotateCcw size={14} strokeWidth={1.75} aria-hidden />}
          onClick={onRetry}
        >
          Tentar de novo
        </Button>
      }
      style={style}
    />
  )
}
