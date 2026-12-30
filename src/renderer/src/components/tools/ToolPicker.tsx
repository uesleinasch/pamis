import { useId, useState } from 'react'
import {
  Alert,
  Button,
  Checkbox,
  Empty,
  Flex,
  Input,
  Modal,
  Segmented,
  Spin,
  Typography,
  theme
} from 'antd'
import { Check, Search } from 'lucide-react'
import {
  TOOL_KINDS,
  TOOL_PRIORITIES,
  type RecommendedTool,
  type ToolKind,
  type ToolPriority
} from '@shared/recommendedTools'
import type { ClaudeTool } from '@shared/types'
import type { ClaudeToolsLoad } from '@renderer/hooks/useClaudeTools'
import { ToolPriorityLabel } from './ToolPriorityLabel'
import { TOOL_ICON, TOOL_KIND_VIEW, searchTools, toolOrigin } from './toolView'

function PickerRow({
  tool,
  reason,
  checked,
  onToggle
}: {
  tool: ClaudeTool
  reason: string | undefined
  checked: boolean
  onToggle: () => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const detailId = useId()
  const { label, icon: Icon } = TOOL_KIND_VIEW[tool.kind]
  const tag = { display: 'inline-flex', alignItems: 'center', gap: 4 }
  return (
    <Checkbox
      checked={!!reason || checked}
      disabled={!!reason}
      onChange={onToggle}
      aria-label={tool.name}
      aria-describedby={detailId}
      style={{ display: 'flex', padding: '8px 12px' }}
      styles={{ label: { flex: 1, minWidth: 0, paddingInlineEnd: 0 } }}
    >
      <Typography.Text ellipsis title={tool.name} style={{ display: 'block', fontWeight: 500 }}>
        {tool.name}
      </Typography.Text>
      <span id={detailId}>
        {tool.description && (
          <Typography.Text
            type="secondary"
            ellipsis
            title={tool.description}
            style={{ display: 'block', fontSize: 13 }}
          >
            {tool.description}
          </Typography.Text>
        )}
        <Flex
          component="span"
          wrap="wrap"
          style={{ columnGap: 10, fontSize: 12, color: token.colorTextSecondary }}
        >
          <span style={tag}>
            <Icon {...TOOL_ICON} />
            {label}
          </span>
          <span style={{ overflowWrap: 'anywhere' }}>{toolOrigin(tool)}</span>
          {reason && (
            <span style={tag}>
              <Check {...TOOL_ICON} />
              {reason}
            </span>
          )}
        </Flex>
      </span>
    </Checkbox>
  )
}

export function ToolPicker({
  open,
  onClose,
  load,
  taken,
  notice,
  canGlobal,
  onAdd
}: {
  open: boolean
  onClose: () => void
  load: ClaudeToolsLoad
  taken: Map<string, string>
  notice?: string | null
  canGlobal?: boolean
  onAdd: (tools: RecommendedTool[]) => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const [query, setQuery] = useState('')
  const [kind, setKind] = useState<ToolKind | 'todos'>('todos')
  const [picked, setPicked] = useState<string[]>([])
  const [priority, setPriority] = useState<ToolPriority>('media')
  const [global, setGlobal] = useState(false)

  const reset = (): void => {
    setQuery('')
    setKind('todos')
    setPicked([])
    setPriority('media')
    setGlobal(false)
  }
  const toggle = (id: string): void =>
    setPicked((ids) => (ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]))
  const found = load.tools && searchTools(load.tools, kind, query)

  return (
    <Modal
      open={open}
      onCancel={onClose}
      afterClose={reset}
      title="Adicionar ferramentas"
      width={640}
      okText={picked.length ? `Adicionar ${picked.length}` : 'Adicionar'}
      okButtonProps={{ disabled: !picked.length }}
      cancelText="Cancelar"
      onOk={() => {
        onAdd(picked.map((id) => ({ id, priority, ...(global && { global }) })))
        onClose()
      }}
    >
      <Flex vertical gap={12}>
        <Input
          allowClear
          autoFocus
          prefix={<Search {...TOOL_ICON} />}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Buscar por nome, descrição ou origem"
          aria-label="Buscar ferramentas"
        />
        <Flex gap={6} wrap="wrap" role="group" aria-label="Tipo de ferramenta">
          {(['todos', ...TOOL_KINDS] as const).map((value) => {
            const view = value === 'todos' ? null : TOOL_KIND_VIEW[value]
            const active = kind === value
            return (
              <Button
                key={value}
                size="small"
                type={active ? 'primary' : 'default'}
                ghost={active}
                aria-pressed={active}
                icon={view && <view.icon {...TOOL_ICON} />}
                onClick={() => setKind(value)}
              >
                {view ? view.many : 'Todos'}
              </Button>
            )
          })}
        </Flex>
        <div
          style={{
            height: 'min(340px, 40vh)',
            overflowY: 'auto',
            border: `1px solid ${token.colorBorder}`,
            borderRadius: token.borderRadius
          }}
        >
          {load.failed ? (
            <Alert
              type="error"
              showIcon
              title="Não foi possível procurar as ferramentas do Claude Code."
              action={
                <Button size="small" onClick={load.reload}>
                  Tentar de novo
                </Button>
              }
              style={{ margin: 12 }}
            />
          ) : !found ? (
            <Flex justify="center" style={{ padding: 48 }}>
              <Spin aria-label="Procurando ferramentas" />
            </Flex>
          ) : found.length ? (
            found.map((tool) => (
              <PickerRow
                key={tool.id}
                tool={tool}
                reason={taken.get(tool.id)}
                checked={picked.includes(tool.id)}
                onToggle={() => toggle(tool.id)}
              />
            ))
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nenhuma ferramenta encontrada">
              <Button
                onClick={() => {
                  setQuery('')
                  setKind('todos')
                }}
              >
                Limpar busca e filtro
              </Button>
            </Empty>
          )}
        </div>
        <Flex gap={16} align="center" wrap="wrap">
          <Flex gap={8} align="center">
            <span>Prioridade</span>
            <Segmented<ToolPriority>
              value={priority}
              onChange={setPriority}
              aria-label="Prioridade das escolhidas"
              options={TOOL_PRIORITIES.map((value) => ({
                value,
                label: <ToolPriorityLabel priority={value} />
              }))}
            />
          </Flex>
          {canGlobal && (
            <Checkbox checked={global} onChange={(event) => setGlobal(event.target.checked)}>
              Global, em todas as tarefas
            </Checkbox>
          )}
        </Flex>
        {notice && <Alert type="info" showIcon title={notice} />}
      </Flex>
    </Modal>
  )
}
