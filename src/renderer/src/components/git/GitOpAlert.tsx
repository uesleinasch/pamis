import { Alert, Button, Collapse, Flex } from 'antd'
import { SquareTerminal } from 'lucide-react'
import { GitPath } from './GitPath'
import type { GitAlertView } from './gitView'

interface GitOpAlertProps {
  view: GitAlertView
  onClose: () => void
  onTerminal: () => void
}

export function GitOpAlert({ view, onClose, onTerminal }: GitOpAlertProps): React.JSX.Element {
  const files = view.files ?? []
  return (
    <div style={{ padding: '8px 12px 0' }}>
      <Alert
        type="error"
        showIcon
        closable={{ onClose, 'aria-label': 'Fechar aviso' }}
        title={view.title}
        description={
          <Flex vertical gap={8} align="start" style={{ minWidth: 0 }}>
            <span>{view.text}</span>
            {files.length > 0 && (
              <ul style={{ margin: 0, paddingInlineStart: 16, alignSelf: 'stretch', minWidth: 0 }}>
                {files.slice(0, 3).map((path) => (
                  <li key={path} style={{ minWidth: 0 }}>
                    <span style={{ display: 'flex', minWidth: 0 }}>
                      <GitPath path={path} />
                    </span>
                  </li>
                ))}
                {files.length > 3 && (
                  <li style={{ color: 'var(--ant-color-text-secondary)' }}>
                    e mais {files.length - 3}
                  </li>
                )}
              </ul>
            )}
            {view.terminal && (
              <Button
                size="small"
                icon={<SquareTerminal size={14} strokeWidth={1.75} aria-hidden />}
                onClick={onTerminal}
              >
                Abrir terminal
              </Button>
            )}
            {view.output && (
              <Collapse
                size="small"
                ghost
                style={{ alignSelf: 'stretch' }}
                items={[
                  {
                    key: 'd',
                    label: 'Detalhes',
                    children: (
                      <pre
                        className="ct-codeblock"
                        style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                      >
                        {view.output}
                      </pre>
                    )
                  }
                ]}
              />
            )}
          </Flex>
        }
      />
    </div>
  )
}
