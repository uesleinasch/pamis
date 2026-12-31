import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { App, AutoComplete, Button, Flex, Space, Tooltip, Typography, theme } from 'antd'
import { Plus, X } from 'lucide-react'
import type { WorkflowAllowedTool } from '@shared/types'
import { COMMON_TOOLS, allowedToolError } from '@shared/allowedTools'
import { asToolRule } from '@shared/commandRules'
import { useFeedItem } from '@renderer/hooks/useFeed'
import { feedMoment } from '@renderer/lib/feedView'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

function ToolRow({
  tool,
  onRemove
}: {
  tool: WorkflowAllowedTool
  onRemove: () => void
}): React.JSX.Element {
  const navigate = useNavigate()
  const { token } = theme.useToken()
  const { origin } = tool
  const item = useFeedItem(origin?.feed_item_id ?? null).data
  const moment = origin && feedMoment(origin.at, new Date())
  return (
    <li>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div className="ct-wf-mono" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
          {tool.rule}
        </div>
        {origin && (
          <div style={{ fontSize: 12, color: token.colorTextTertiary, overflowWrap: 'anywhere' }}>
            &quot;Sempre permitir&quot; na execução{' '}
            <span className="ct-wf-mono">#{origin.run_id}</span>, {moment?.day} às{' '}
            <span className="ct-wf-mono">{moment?.time}</span>
            {item && (
              <>
                {' · '}
                <Typography.Link onClick={() => void navigate(`/feed?id=${item.id}`)}>
                  Ver no Feed
                </Typography.Link>
              </>
            )}
          </div>
        )}
      </div>
      <Tooltip title="Remover">
        <Button
          type="text"
          size="small"
          aria-label={`Remover ${tool.rule}`}
          icon={<X {...ICON} />}
          onClick={onRemove}
        />
      </Tooltip>
    </li>
  )
}

export function WfAllowedTools({
  tools,
  total,
  onChange
}: {
  tools: WorkflowAllowedTool[]
  total: boolean
  onChange: (tools: WorkflowAllowedTool[]) => void
}): React.JSX.Element {
  const { message } = App.useApp()
  const [text, setText] = useState('')
  const rule = asToolRule(text)
  const error = rule ? allowedToolError(tools, rule) : null

  if (total)
    return (
      <Typography.Text type="secondary" style={{ fontSize: 12 }}>
        Com acesso total, o passo não pede permissão nem consulta as ferramentas permitidas.
        {tools.length === 1 && ' A regra fica guardada e volta a valer na Restrita.'}
        {tools.length > 1 &&
          ` As ${tools.length} regras ficam guardadas e voltam a valer na Restrita.`}
      </Typography.Text>
    )

  const add = (): void => {
    if (!rule || error) return
    onChange([...tools, { rule }])
    setText('')
  }
  const remove = (tool: WorkflowAllowedTool): void => {
    onChange(tools.filter((t) => t !== tool))
    void message.success('Regra removida. Se um passo precisar dela, ele pede de novo no Feed.')
  }

  return (
    <div>
      <Flex align="baseline" gap={8} style={{ marginBottom: 4 }}>
        <span style={{ fontWeight: 500 }}>Ferramentas permitidas</span>
        {tools.length > 0 && (
          <Typography.Text type="secondary" className="ct-wf-mono" style={{ fontSize: 12 }}>
            {tools.length}
          </Typography.Text>
        )}
      </Flex>
      <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 8 }}>
        Valem em todo passo restrito deste workflow, somadas às do agente. Fora da lista, o passo
        pede no Feed.
      </Typography.Text>
      {tools.length ? (
        <ul className="ct-wf-rules" aria-label="Ferramentas permitidas">
          {tools.map((tool) => (
            <ToolRow key={tool.rule} tool={tool} onRemove={() => remove(tool)} />
          ))}
        </ul>
      ) : (
        <p className="ct-wf-rules-empty">
          Nenhuma ainda. Quando um passo pedir uma ferramenta fora da lista, marque &quot;Sempre
          permitir neste workflow&quot; no Feed e a regra aparece aqui.
        </p>
      )}
      <Space.Compact style={{ width: '100%' }}>
        <AutoComplete
          value={text}
          onChange={setText}
          options={COMMON_TOOLS.filter((value) => !tools.some((t) => t.rule === value)).map(
            (value) => ({ value })
          )}
          showSearch={{
            filterOption: (input, option) =>
              String(option?.value ?? '')
                .toLowerCase()
                .includes(input.toLowerCase())
          }}
          status={error ? 'error' : undefined}
          placeholder="Ex.: git log * ou WebFetch"
          aria-label="Nova regra"
          style={{ flex: 1, minWidth: 0 }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.defaultPrevented) add()
          }}
        />
        <Button icon={<Plus {...ICON} />} disabled={!rule || !!error} onClick={add}>
          Adicionar
        </Button>
      </Space.Compact>
      {error && (
        <Typography.Text
          type="danger"
          role="alert"
          style={{ fontSize: 12, display: 'block', marginTop: 4 }}
        >
          {error}
        </Typography.Text>
      )}
    </div>
  )
}
