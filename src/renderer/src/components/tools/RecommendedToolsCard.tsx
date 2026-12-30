import { useEffect, useRef, useState } from 'react'
import { App, Button, Flex, Select, Switch, Tooltip, Typography, theme } from 'antd'
import { Lock, Plus, Puzzle, TriangleAlert, Undo2, X } from 'lucide-react'
import {
  PAMIS_TOOLS,
  TOOL_PRIORITIES,
  parseRecommendedTools,
  resolveRecommendedTools,
  splitToolId,
  type RecommendedTool,
  type RecommendedToolsOwner,
  type ResolvedTool,
  type ToolPriority
} from '@shared/recommendedTools'
import type { Project, Task } from '@shared/types'
import { SectionCard } from '@renderer/components/shell/SectionCard'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { useClaudeTools } from '@renderer/hooks/useClaudeTools'
import { PamisMcpNotice } from './PamisMcpNotice'
import { ToolPicker } from './ToolPicker'
import { ToolPriorityLabel } from './ToolPriorityLabel'
import {
  appendTools,
  editableTools,
  inheritedTools,
  ownList,
  patchTaskTool,
  patchTool,
  removeTaskTool,
  type ToolList
} from './toolList'
import { TOOL_ICON, TOOL_KIND_VIEW, TOOL_SOURCE_LABEL, pamisMcpGap } from './toolView'

interface RowActions {
  on: boolean
  locked: boolean
  onToggle: (on: boolean) => void
  onPriority: (priority: ToolPriority) => void
  onRemove: () => void
}

function ToolRow({
  tool,
  toggle,
  missing,
  on,
  locked,
  onToggle,
  onPriority,
  onRemove
}: RowActions & { tool: ResolvedTool; toggle: string; missing: boolean }): React.JSX.Element {
  const { token } = theme.useToken()
  const { kind, name } = splitToolId(tool.id)
  const { label, icon: KindIcon } = TOOL_KIND_VIEW[kind]
  const origin = TOOL_SOURCE_LABEL[tool.source]
  const tag = { display: 'inline-flex', alignItems: 'center', gap: 4 }
  return (
    <li
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) auto',
        columnGap: 8,
        alignItems: 'center',
        padding: '8px 0'
      }}
    >
      <div style={{ minWidth: 0 }}>
        <Typography.Text ellipsis title={name} style={{ display: 'block' }}>
          {name}
        </Typography.Text>
        <Flex wrap="wrap" style={{ columnGap: 10, fontSize: 12, color: token.colorTextSecondary }}>
          <span style={tag}>
            <KindIcon {...TOOL_ICON} />
            {label}
          </span>
          <span style={tag}>{origin}</span>
          {missing && (
            <span style={{ ...tag, color: token.colorWarning }}>
              <TriangleAlert {...TOOL_ICON} />
              Não está instalada
            </span>
          )}
        </Flex>
        <label
          style={{
            ...tag,
            gap: 6,
            marginTop: 4,
            fontSize: 12,
            cursor: locked ? 'default' : 'pointer'
          }}
        >
          <Switch
            size="small"
            checked={on}
            disabled={locked || undefined}
            onChange={onToggle}
            aria-label={`${toggle}: ${name}`}
          />
          {toggle}
        </label>
      </div>
      <Flex align="center" gap={2}>
        <Select<ToolPriority>
          size="small"
          variant="borderless"
          value={tool.priority}
          disabled={locked || undefined}
          onChange={onPriority}
          aria-label={`Prioridade de ${name}`}
          popupMatchSelectWidth={false}
          style={{ width: 108 }}
          options={TOOL_PRIORITIES.map((value) => ({
            value,
            label: <ToolPriorityLabel priority={value} />
          }))}
        />
        {locked ? (
          <Tooltip title={origin}>
            <span
              role="img"
              aria-label={origin}
              style={{
                ...tag,
                width: 24,
                justifyContent: 'center',
                color: token.colorTextTertiary
              }}
            >
              <Lock {...TOOL_ICON} />
            </span>
          </Tooltip>
        ) : (
          <Tooltip title="Remover">
            <Button
              size="small"
              type="text"
              aria-label={`Remover ${name}`}
              icon={<X {...TOOL_ICON} />}
              onClick={onRemove}
            />
          </Tooltip>
        )}
      </Flex>
    </li>
  )
}

interface ToolsCardProps {
  projectId: number | null
  tools: ResolvedTool[]
  toggle: string
  hint: string | null
  empty: string
  actions: (tool: ResolvedTool) => RowActions
  /** Ferramentas que não dá para escolher, com o motivo. */
  taken: Map<string, string>
  notice?: string | null
  canGlobal?: boolean
  onAdd: (tools: RecommendedTool[]) => void
  children?: React.ReactNode
}

function ToolsCard({
  projectId,
  tools,
  toggle,
  hint,
  empty,
  actions,
  taken,
  notice,
  canGlobal,
  onAdd,
  children
}: ToolsCardProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const load = useClaudeTools(projectId)
  const gap = pamisMcpGap(load.tools)
  return (
    <SectionCard icon={Puzzle} title="Ferramentas recomendadas">
      {gap && <PamisMcpNotice gap={gap} onInstalled={load.reload} />}
      {hint && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {hint}
        </Typography.Text>
      )}
      <ul
        aria-label="Ferramentas recomendadas"
        style={{ listStyle: 'none', margin: 0, padding: 0 }}
      >
        {tools.map((tool) => (
          <ToolRow
            key={tool.id}
            tool={tool}
            toggle={toggle}
            missing={
              load.tools !== null &&
              !load.tools.some(({ id }) => id === tool.id) &&
              !(tool.source === 'pamis' && gap !== 'missing')
            }
            {...actions(tool)}
          />
        ))}
      </ul>
      {tools.length === PAMIS_TOOLS.length && (
        <Typography.Text type="secondary">{empty}</Typography.Text>
      )}
      <Flex gap={8} align="center" wrap="wrap">
        <Button
          icon={<Plus {...TOOL_ICON} />}
          onClick={() => {
            load.reload()
            setOpen(true)
          }}
        >
          Adicionar ferramentas
        </Button>
        {children}
      </Flex>
      <ToolPicker
        open={open}
        onClose={() => setOpen(false)}
        load={load}
        taken={new Map([...taken, ...PAMIS_TOOLS.map(pamisReason)])}
        notice={notice}
        canGlobal={canGlobal}
        onAdd={onAdd}
      />
    </SectionCard>
  )
}

const pamisReason = ({ id }: RecommendedTool): [string, string] => [id, TOOL_SOURCE_LABEL.pamis]
const listed = ({ id }: RecommendedTool): [string, string] => [id, 'Já está na lista']

type Edit = (raw: string | null) => ToolList
type SaveList = (edit: Edit, text?: string) => Promise<void>

/** Cada edição parte da anterior ainda não relida do banco: dois cliques rápidos valem os dois. */
function useToolList(
  stored: string | null,
  write: (list: ToolList) => Promise<unknown>,
  refresh: () => Promise<void>
): { raw: string | null; save: SaveList } {
  const { message } = App.useApp()
  const [unsaved, setUnsaved] = useState<{ raw: string | null } | null>(null)
  const latest = useRef<{ raw: string | null } | null>(null)
  const pending = useRef(0)
  const key = 'recommended-tools'

  useEffect(() => () => message.destroy(key), [message])

  const save: SaveList = async (edit, text) => {
    message.destroy(key)
    const before = latest.current ? latest.current.raw : stored
    const list = edit(before)
    const next = { raw: list?.length ? JSON.stringify(list) : null }
    latest.current = next
    setUnsaved(next)
    pending.current++
    try {
      await write(list)
      if (text && latest.current === next) {
        message.success({
          key,
          duration: 5,
          content: (
            <span>
              {text} ·{' '}
              <Button
                type="link"
                size="small"
                style={{ paddingInline: 0 }}
                onClick={() => void save(() => parseList(before))}
              >
                Desfazer
              </Button>
            </span>
          )
        })
      }
    } catch (error) {
      message.error(errorMessage(error))
    }
    try {
      await refresh()
    } finally {
      pending.current--
      if (pending.current === 0) {
        latest.current = null
        setUnsaved(null)
      }
    }
  }
  return { raw: unsaved ? unsaved.raw : stored, save }
}

const parseList = (raw: string | null): ToolList => (raw ? parseRecommendedTools(raw) : null)

export function TaskToolsCard({
  task,
  projectId,
  refreshTask
}: {
  task: Task
  projectId: number | null
  refreshTask: () => Promise<void>
}): React.JSX.Element {
  const { raw, save } = useToolList(
    task.recommended_tools ?? null,
    (recommended_tools) => window.api.updateTask(task.id, { recommended_tools }),
    refreshTask
  )
  const at = (value: string | null): RecommendedToolsOwner => ({
    ...task,
    recommended_tools: value
  })
  const owner = at(raw)
  const own = ownList(owner)
  const inherited = inheritedTools(owner)
  const from = inherited[0]?.source === 'parent' ? 'da tarefa pai' : 'do projeto'
  const tools = resolveRecommendedTools(owner)
  const becomesOwn = own ? undefined : 'Esta tarefa agora tem lista própria'
  const inheritsAgain = inherited.length
    ? `A tarefa voltou a herdar ${from}`
    : 'Ferramentas da tarefa removidas'

  const actions = ({ id, enabled, locked }: ResolvedTool): RowActions => ({
    on: enabled,
    locked,
    onToggle: (on) => void save((value) => patchTaskTool(at(value), id, { off: !on }), becomesOwn),
    onPriority: (priority) =>
      void save((value) => patchTaskTool(at(value), id, { priority }), becomesOwn),
    onRemove: () =>
      void save(
        (value) => removeTaskTool(at(value), id),
        becomesOwn ??
          (editableTools(owner).length === 1 ? inheritsAgain : `${splitToolId(id).name} removida`)
      )
  })

  return (
    <ToolsCard
      projectId={projectId}
      tools={tools}
      toggle="Usar"
      hint={
        own ? 'Esta tarefa tem lista própria.' : inherited.length ? `Herda a lista ${from}.` : null
      }
      empty="Nenhuma outra ferramenta recomendada. Escolha skills, agentes e outras para esta tarefa."
      actions={actions}
      taken={
        new Map([
          ...(own ?? []).map(listed),
          ...tools
            .filter(({ source }) => source === 'global')
            .map(({ id }): [string, string] => [id, TOOL_SOURCE_LABEL.global])
        ])
      }
      notice={
        own || !inherited.length
          ? null
          : inherited.length === 1
            ? `A que você adicionar substitui a ferramenta herdada ${from}.`
            : `As que você adicionar substituem as ${inherited.length} herdadas ${from}.`
      }
      onAdd={(added) =>
        void save(
          (value) => appendTools(parseList(value), added),
          inherited.length ? becomesOwn : undefined
        )
      }
    >
      {own && inherited.length > 0 && (
        <Tooltip title={`Voltar a herdar ${from}`}>
          <Button
            icon={<Undo2 {...TOOL_ICON} />}
            onClick={() => void save(() => null, inheritsAgain)}
          >
            Herdar
          </Button>
        </Tooltip>
      )}
    </ToolsCard>
  )
}

export function ProjectToolsCard({
  project,
  onChanged
}: {
  project: Project
  onChanged: () => Promise<void>
}): React.JSX.Element {
  const { raw, save } = useToolList(
    project.recommended_tools ?? null,
    (recommended_tools) => window.api.updateProject(project.id, { recommended_tools }),
    onChanged
  )
  const list = parseRecommendedTools(raw)
  const patch = (id: string, change: Partial<RecommendedTool>): void =>
    void save((value) => patchTool(parseRecommendedTools(value), id, change))

  return (
    <ToolsCard
      projectId={project.id}
      tools={resolveRecommendedTools({ project_recommended_tools: raw })}
      toggle="Global"
      hint={
        list.length
          ? 'As globais valem em todas as tarefas. As outras, nas tarefas sem lista própria.'
          : null
      }
      empty="Nenhuma outra ferramenta recomendada. Escolha as que as tarefas deste projeto devem usar."
      actions={({ id, source }) => ({
        on: source !== 'project',
        locked: source === 'pamis',
        onToggle: (global) => patch(id, { global }),
        onPriority: (priority) => patch(id, { priority }),
        onRemove: () =>
          void save(
            (value) => parseRecommendedTools(value).filter((tool) => tool.id !== id),
            `${splitToolId(id).name} removida do projeto`
          )
      })}
      taken={new Map(list.map(listed))}
      canGlobal
      onAdd={(added) => void save((value) => appendTools(parseList(value), added))}
    />
  )
}
