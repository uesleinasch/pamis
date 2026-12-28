import { useRef, useState, type ReactNode } from 'react'
import {
  App,
  AutoComplete,
  Button,
  Dropdown,
  Flex,
  InputNumber,
  Select,
  Switch,
  Tooltip,
  Typography,
  theme
} from 'antd'
import { Bot, Undo2 } from 'lucide-react'
import {
  KNOWN_MODELS,
  MAX_SUBAGENTS,
  exactModelId,
  mergeWorkMode,
  modelLabel,
  parseWorkMode,
  resolveWorkMode,
  type WorkMethod,
  type WorkMode,
  type WorkModeChange,
  type WorkModeOwner,
  type WorkModePatch
} from '@shared/workMode'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { PropPill } from './propertyPills'
import { WORK_MODE_ORIGIN, workModeSummary } from './workModeView'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const METHODS: { value: WorkMethod; label: string }[] = [
  { value: 'auto', label: 'Automático' },
  { value: 'tdd', label: 'TDD' },
  { value: 'sdd', label: 'SDD' }
]
const MODEL_OPTIONS = KNOWN_MODELS.map((id) => ({ value: modelLabel(id) }))

function WorkModeRow({
  label,
  origin,
  onReset,
  children
}: {
  label: string
  origin: string | null
  onReset: (() => void) | null
  children: ReactNode
}): React.JSX.Element {
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) 132px 24px',
        gap: 8,
        alignItems: 'center',
        minHeight: 40
      }}
    >
      <div style={{ minWidth: 0 }}>
        <div>{label}</div>
        {origin && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {origin}
          </Typography.Text>
        )}
      </div>
      <Flex justify="flex-end" style={{ minWidth: 0 }}>
        {children}
      </Flex>
      {onReset ? (
        <Tooltip title="Voltar a herdar">
          <Button
            size="small"
            type="text"
            aria-label={`Voltar a herdar: ${label}`}
            icon={<Undo2 {...ICON} />}
            onClick={onReset}
          />
        </Tooltip>
      ) : (
        <span />
      )}
    </div>
  )
}

function ModelField({
  value,
  onCommit
}: {
  value: string | null
  onCommit: (id: string | null) => void
}): React.JSX.Element {
  const { message } = App.useApp()
  const shown = value ? modelLabel(value) : ''
  const [draft, setDraft] = useState<string | null>(null)
  const commit = (raw: string | null = ''): void => {
    setDraft(null)
    const text = raw?.trim()
    if (text === undefined || text === shown) return
    const id = text ? exactModelId(text) : null
    if (text && !id) {
      message.error('Informe o modelo com a versão, como Opus 5.6 ou claude-opus-5-6')
      return
    }
    onCommit(id)
  }
  return (
    <AutoComplete
      value={draft ?? shown}
      options={MODEL_OPTIONS}
      placeholder="Padrão"
      aria-label="Modelo e versão"
      style={{ width: '100%' }}
      onChange={(next?: string) => setDraft(next ?? '')}
      onSelect={commit}
      onBlur={() => commit(draft)}
    />
  )
}

interface WorkModePillProps {
  owner: WorkModeOwner
  inherits: boolean
  onSave: (mode: WorkModePatch) => Promise<void>
}

function WorkModeEditor({ owner, inherits, onSave }: WorkModePillProps): React.JSX.Element {
  const { message } = App.useApp()
  const [unsaved, setUnsaved] = useState<WorkModePatch | null>(null)
  const latest = useRef<WorkModePatch | null>(null)
  const pending = useRef(0)
  const own = unsaved ?? parseWorkMode(owner.work_mode)
  const mode = resolveWorkMode({ ...owner, work_mode: JSON.stringify(own) })

  const save = async (change: WorkModeChange): Promise<void> => {
    const base = latest.current ? JSON.stringify(latest.current) : owner.work_mode
    const next = mergeWorkMode(base, change) ?? {}
    latest.current = next
    setUnsaved(next)
    pending.current++
    try {
      await onSave(next)
    } catch (error) {
      message.error(errorMessage(error))
    } finally {
      pending.current--
      if (pending.current === 0) {
        latest.current = null
        setUnsaved(null)
      }
    }
  }
  const row = (key: keyof WorkMode): { origin: string | null; onReset: (() => void) | null } => {
    const { source } = mode[key]
    return {
      origin: inherits && source !== 'own' ? WORK_MODE_ORIGIN[source] : null,
      onReset: inherits && own[key] !== undefined ? () => void save({ [key]: null }) : null
    }
  }

  return (
    <Flex vertical gap={4}>
      <WorkModeRow label="Usar subagentes" {...row('subagents')}>
        <Switch
          checked={mode.subagents.value}
          onChange={(subagents) => void save({ subagents })}
          aria-label="Usar subagentes"
        />
      </WorkModeRow>
      {mode.subagents.value && (
        <WorkModeRow label="Máximo ao mesmo tempo" {...row('max_subagents')}>
          <InputNumber
            min={1}
            max={MAX_SUBAGENTS}
            precision={0}
            value={mode.max_subagents.value}
            onChange={(max) => max && void save({ max_subagents: max })}
            style={{ width: '100%' }}
            aria-label="Máximo de subagentes ao mesmo tempo"
          />
        </WorkModeRow>
      )}
      <WorkModeRow label="Trabalho paralelo" {...row('parallel')}>
        <Switch
          checked={mode.parallel.value}
          onChange={(parallel) => void save({ parallel })}
          aria-label="Trabalho paralelo"
        />
      </WorkModeRow>
      <WorkModeRow label="Método" {...row('method')}>
        <Select
          value={mode.method.value}
          options={METHODS}
          onChange={(method) => void save({ method })}
          style={{ width: '100%' }}
          aria-label="Método de trabalho"
        />
      </WorkModeRow>
      <WorkModeRow label="Modelo" {...row('model')}>
        <ModelField value={mode.model.value} onCommit={(model) => void save({ model })} />
      </WorkModeRow>
      <Typography.Text type="secondary" style={{ fontSize: 12, marginTop: 4 }}>
        No trabalho paralelo, cada tarefa usa a própria cópia do repositório.
      </Typography.Text>
    </Flex>
  )
}

export function WorkModePill(props: WorkModePillProps): React.JSX.Element {
  const summary = workModeSummary(resolveWorkMode(props.owner))
  return (
    <PropPill
      label="Modo de trabalho"
      icon={Bot}
      width={320}
      muted={!summary}
      content={<WorkModeEditor {...props} />}
    >
      <span className="ct-ellipsis" title={summary || undefined}>
        {summary || 'Modo de trabalho'}
      </span>
    </PropPill>
  )
}

export function SubtaskModel({
  name,
  own,
  inherited,
  onPick
}: {
  name: string
  own: string | null
  inherited: string | null
  onPick: (model: string | null) => void
}): React.JSX.Element {
  const { token } = theme.useToken()
  const effective = own ?? inherited
  const shown = effective ? modelLabel(effective) : 'Modelo padrão'
  const models = [...new Set([...KNOWN_MODELS, ...(own ? [own] : [])])]
  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: [
          { key: '', label: inherited ? `Herdar (${modelLabel(inherited)})` : 'Herdar' },
          { type: 'divider' },
          ...models.map((id) => ({ key: id, label: modelLabel(id) }))
        ],
        selectable: true,
        selectedKeys: [own ?? ''],
        onClick: ({ key }) => onPick(key || null)
      }}
    >
      <Button
        size="small"
        type="text"
        aria-label={`Modelo de ${name}: ${shown}`}
        icon={<Bot {...ICON} />}
        style={{
          alignSelf: 'flex-start',
          fontSize: 12,
          paddingInline: 4,
          minWidth: 0,
          maxWidth: '100%',
          color: own ? token.colorText : token.colorTextTertiary
        }}
      >
        <span className="ct-ellipsis" title={shown}>
          {shown}
        </span>
      </Button>
    </Dropdown>
  )
}
