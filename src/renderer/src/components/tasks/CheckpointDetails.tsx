import { useState } from 'react'
import { Button, Typography, theme } from 'antd'
import type { TaskHistoryItem } from '@shared/types'
import { plural } from '@renderer/lib/feedView'

const { Text } = Typography

const FILES_SHOWN = 3
const LIST = { margin: 0, paddingInlineStart: 18, overflowWrap: 'anywhere' } as const

interface CheckpointDetailsProps {
  item: TaskHistoryItem
  folded?: boolean
}

export function CheckpointDetails({
  item,
  folded = false
}: CheckpointDetailsProps): React.JSX.Element {
  const { token } = theme.useToken()
  const [open, setOpen] = useState(!folded)
  const [all, setAll] = useState(false)
  const { decisions = [], files = [] } = item
  const extras = [
    decisions.length > 0 && plural(decisions.length, 'decisão', 'decisões'),
    files.length > 0 && plural(files.length, 'arquivo', 'arquivos')
  ]
    .filter(Boolean)
    .join(' e ')

  return (
    <>
      {item.done && (
        <Text type="secondary">
          <b>Feito:</b> {item.done}
        </Text>
      )}
      {item.remaining && (
        <Text type="secondary">
          <b>Falta:</b> {item.remaining}
        </Text>
      )}
      {folded && extras && (
        <Button
          type="link"
          size="small"
          style={{ paddingInline: 0, alignSelf: 'flex-start' }}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {`${open ? 'Ocultar' : 'Ver'} ${extras}`}
        </Button>
      )}
      {open && decisions.length > 0 && (
        <Text type="secondary" style={{ display: 'block' }}>
          <b>Decisões:</b>
          <ul style={LIST} aria-label="Decisões">
            {decisions.map((decision) => (
              <li key={decision}>{decision}</li>
            ))}
          </ul>
        </Text>
      )}
      {open && files.length > 0 && (
        <Text type="secondary" style={{ display: 'block' }}>
          <b>Arquivos:</b>
          <ul style={LIST} aria-label="Arquivos">
            {(all ? files : files.slice(0, FILES_SHOWN)).map(({ path, why }) => (
              <li key={path}>
                <span
                  style={{
                    fontFamily: token.fontFamilyCode,
                    fontSize: 12,
                    color: token.colorText
                  }}
                >
                  {path}
                </span>
                {why && `: ${why}`}
              </li>
            ))}
          </ul>
          {files.length > FILES_SHOWN && (
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 0 }}
              aria-expanded={all}
              onClick={() => setAll(!all)}
            >
              {all ? 'Mostrar menos' : `Mostrar mais ${files.length - FILES_SHOWN}`}
            </Button>
          )}
        </Text>
      )}
    </>
  )
}
