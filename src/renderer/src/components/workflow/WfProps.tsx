import { Children, cloneElement, isValidElement, useId, type ReactNode } from 'react'
import {
  Alert,
  App,
  Button,
  Divider,
  Flex,
  Form,
  Input,
  InputNumber,
  Segmented,
  Select,
  Space,
  Tag,
  Tooltip,
  Typography
} from 'antd'
import {
  AlignLeft,
  ArrowRight,
  Bot,
  BotMessageSquare,
  BellRing,
  Braces,
  CalendarClock,
  Check,
  CircleCheck,
  CircleX,
  CopyPlus,
  Crown,
  ExternalLink,
  Folder,
  Feather,
  FileText,
  Info,
  Keyboard,
  ListFilter,
  MessagesSquare,
  Network,
  Plus,
  Puzzle,
  Repeat,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  SquareCheck,
  SquareDashedMousePointer,
  Spline,
  TextCursorInput,
  Trash2,
  TriangleAlert,
  UserRound,
  WandSparkles,
  Waypoints,
  X,
  type LucideIcon
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { ModelField } from '@renderer/components/tasks/ModelField'
import { modelHint } from '@renderer/components/tasks/modelHint'
import { modelLabel, modelText } from '@shared/workMode'
import type { UseClaudeAgentsReturn } from '@renderer/hooks/useClaudeAgents'
import type {
  Agent,
  AgentSkill,
  Project,
  WorkflowAskKind,
  WorkflowCondition,
  WorkflowEffort,
  WorkflowEndResult,
  WorkflowNodeOutput,
  WorkflowOutputField,
  WorkflowGraph,
  WorkflowNode
} from '@shared/types'
import {
  canConnect,
  COMMAND_TIMEOUT_DEFAULT_MINUTES,
  COMMAND_TIMEOUT_MAX_MINUTES,
  effectiveRunSettings,
  hasBranches,
  MAX_LOOPS_LIMIT,
  MAX_OUTPUT_FIELDS,
  OUTPUT_FIELD_NAME,
  OUTPUT_VAR_PATTERN,
  outputKey,
  resolveMaxTurns,
  turns,
  type Connection
} from '@shared/workflowGraph'
import { dangerousCommand } from '@shared/dangerousCommand'
import { Field, Section } from '@renderer/components/shell/SectionHeader'
import { KeyCombo } from '@renderer/components/shell/Kbd'
import { CLAUDE_AGENT, catalogRoute, claudeAgentOptions, type AgentOption } from './catalog'
import { NODE_ICONS, TRIGGER_ICONS } from './workflowIcons'
import { formatUsd, startTrigger, stepLimitsText, triggerSummary } from './workflowCentral'
import type { WfView } from './WfNode'
import {
  CONDITION_RULES,
  NODE_LABELS,
  effectiveModel,
  isStep,
  nodeTitle,
  reconnectRefusal,
  splitExtras,
  supportSkills,
  updateNode,
  setQuestionAsk,
  deadlineText,
  DEADLINE_OPTIONS,
  EFFORT_HINT,
  EFFORT_OPTIONS,
  OUTPUT_FIELD_TYPES,
  freeFieldName,
  suggestModel,
  visibleTo,
  type Selection
} from './workflowEditor'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const SHORTCUTS: [string, string][] = [
  ['Delete', 'Apaga a seleção'],
  ['Ctrl+Z', 'Desfaz'],
  ['Ctrl+Shift+Z', 'Refaz'],
  ['Ctrl+C', 'Copia'],
  ['Ctrl+V', 'Cola'],
  ['Ctrl+D', 'Duplica'],
  ['Ctrl+A', 'Seleciona tudo'],
  ['Ctrl+S', 'Salva agora'],
  ['Ctrl+Enter', 'Roda'],
  ['Shift+1', 'Ajusta à tela'],
  ['Esc', 'Limpa a seleção']
]

export interface WfPropsProps {
  view: WfView
  claude: UseClaudeAgentsReturn
  projects: Project[]
  selection: Selection
  onGraph: (update: (graph: WorkflowGraph) => WorkflowGraph) => void
  onSelect: (selection: Selection) => void
  onRemove: () => void
  onDuplicate: () => void
  onOptions: () => void
  locked: boolean
  onReconnect: (edgeId: string, target: string) => void
  onConnect: (connection: Connection) => void
}

export function Head({
  icon: Icon,
  title
}: {
  icon: LucideIcon
  title: string
}): React.JSX.Element {
  return (
    <div className="ct-wf-panel-head">
      <Icon {...ICON} />
      <Typography.Text ellipsis={{ tooltip: title }} style={{ flex: 1, fontWeight: 600 }}>
        {title}
      </Typography.Text>
    </div>
  )
}

export function F({
  label,
  extra,
  children
}: {
  label: string
  extra?: ReactNode
  children: ReactNode
}): React.JSX.Element {
  const id = useId()
  const [control, ...rest] = Children.toArray(children)
  return (
    <Form.Item label={label} htmlFor={id} extra={extra} style={{ marginBottom: 14 }}>
      {isValidElement<{ id?: string }>(control) ? cloneElement(control, { id }) : control}
      {rest}
    </Form.Item>
  )
}

export function PermissionLabel({ total }: { total: boolean }): React.JSX.Element {
  return total ? (
    <Typography.Text type="warning">
      <ShieldAlert {...ICON} style={{ verticalAlign: -2 }} /> Acesso total
    </Typography.Text>
  ) : (
    <span>
      <ShieldCheck {...ICON} style={{ verticalAlign: -2 }} /> Restrita
    </span>
  )
}

function SkillsField({
  own,
  fromSupport = [],
  extras,
  skills,
  teamId,
  onChange
}: {
  own: number[]
  fromSupport?: { id: number; from: string }[]
  extras: number[]
  skills: AgentSkill[]
  teamId: number | null
  onChange: (ids: number[]) => void
}): React.JSX.Element {
  const skillName = (id: number): string => skills.find((s) => s.id === id)?.name ?? `#${id}`
  return (
    <F
      label="Skills"
      extra="Tracejadas valem só neste passo. Também dá para arrastar uma skill da paleta para cima do nó."
    >
      <Flex vertical gap={8}>
        <Flex gap={4} wrap="wrap">
          {own.map((id) => (
            <Tooltip key={`a${id}`} title="Do agente: mude no editor do agente">
              <Tag
                variant="filled"
                className="ct-wf-skill-tag"
                icon={<Puzzle {...ICON} size={12} />}
              >
                <span className="ct-wf-tag-text">{skillName(id)}</span>
              </Tag>
            </Tooltip>
          ))}
          {fromSupport.map((s) => (
            <Tooltip
              key={`s${s.id}`}
              title={`Do agente de apoio ${s.from}: mude no editor do agente`}
            >
              <Tag
                variant="filled"
                className="ct-wf-skill-tag"
                icon={<BotMessageSquare {...ICON} size={12} />}
              >
                <span className="ct-wf-tag-text">{skillName(s.id)}</span>
              </Tag>
            </Tooltip>
          ))}
          {extras.map((id) => (
            <Tag
              key={`x${id}`}
              closable
              className="ct-wf-skill-tag extra"
              icon={<Puzzle {...ICON} size={12} />}
              onClose={(e) => {
                e.preventDefault()
                onChange(extras.filter((x) => x !== id))
              }}
            >
              <Tooltip title={skillName(id)}>
                <span className="ct-wf-tag-text">{skillName(id)}</span>
              </Tooltip>
            </Tag>
          ))}
          {own.length + fromSupport.length + extras.length === 0 && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              Nenhuma skill
            </Typography.Text>
          )}
        </Flex>
        <Select
          size="small"
          placeholder="Adicionar skill só neste passo"
          value={null}
          options={skills
            .filter(
              (s) =>
                visibleTo(s, teamId) &&
                !extras.includes(s.id) &&
                !own.includes(s.id) &&
                !fromSupport.some((x) => x.id === s.id)
            )
            .map((s) => ({ value: s.id, label: s.name }))}
          onChange={(id: number) => onChange([...extras, id])}
          style={{ width: '100%' }}
        />
      </Flex>
    </F>
  )
}

function workflowDir(view: WfView, projects: Project[]): [string, string] {
  const { workflow: wf, team } = view
  const project = projects.find((p) => p.id === wf.project_id)
  return wf.working_dir
    ? [wf.working_dir, '']
    : project?.working_dir
      ? [project.working_dir, 'do projeto']
      : team?.working_dir
        ? [team.working_dir, 'do time']
        : ['~', 'padrão']
}

function Summary({
  view,
  projects,
  onOptions
}: Pick<WfPropsProps, 'view' | 'projects' | 'onOptions'>): React.JSX.Element {
  const { workflow: wf, team } = view
  const project = projects.find((p) => p.id === wf.project_id)
  const [dir, from] = workflowDir(view, projects)
  const model =
    modelText(wf.default_model) ??
    (team?.default_model
      ? `${modelLabel(team.default_model)} · do time`
      : team
        ? 'o time está sem modelo'
        : 'padrão do Claude Code')
  const total = effectiveRunSettings(wf, team).fullAccess
  return (
    <>
      <Head icon={Waypoints} title="Workflow" />
      <div className="ct-wf-panel-body">
        <Flex vertical gap={18}>
          <Section icon={SlidersHorizontal} title="Resumo">
            <Field label="Time">
              <Typography.Text ellipsis={{ tooltip: team?.name }}>
                {team?.name ?? 'Global'}
              </Typography.Text>
            </Field>
            <Field label="Projeto">
              <Typography.Text ellipsis={{ tooltip: project?.name }}>
                {project?.name ?? 'Sem projeto'}
              </Typography.Text>
            </Field>
            <Field label="Pasta">
              <Flex gap={6} align="baseline" style={{ minWidth: 0 }}>
                <Typography.Text ellipsis={{ tooltip: dir }} className="ct-wf-mono">
                  {dir}
                </Typography.Text>
                {from && (
                  <Typography.Text type="secondary" style={{ fontSize: 12, flex: 'none' }}>
                    {from}
                  </Typography.Text>
                )}
              </Flex>
            </Field>
            <Field label="Modelo">
              <Typography.Text ellipsis={{ tooltip: model }} className="ct-wf-mono">
                {model}
              </Typography.Text>
            </Field>
            <Field label="Sessão">
              {wf.session_mode === 'nova' ? 'Nova sessão por passo' : 'Sessão única'}
            </Field>
            {team && (
              <Field label="Membros">
                <Typography.Text ellipsis>
                  {wf.member_session_mode === 'continuar'
                    ? 'Continuam a própria sessão'
                    : 'Sessão nova, com resumo'}
                </Typography.Text>
              </Field>
            )}
            <Field label="Passo">
              {wf.lean_steps ? (
                <span>
                  <Feather {...ICON} style={{ verticalAlign: -2 }} /> Enxuto
                </span>
              ) : (
                'Com a sua configuração'
              )}
            </Field>
            <Field label="Permissão">
              <PermissionLabel total={total} />
            </Field>
            <Field label="Gatilho">
              <Typography.Text ellipsis={{ tooltip: triggerSummary(wf) }}>
                {triggerSummary(wf)}
              </Typography.Text>
            </Field>
            <Field label="Limites">
              <Typography.Text
                ellipsis={{ tooltip: stepLimitsText(wf, ' · ') }}
                className="ct-wf-mono"
              >
                {stepLimitsText(wf, ' · ')}
              </Typography.Text>
            </Field>
            <Button
              icon={<Settings2 {...ICON} />}
              onClick={onOptions}
              style={{ alignSelf: 'start' }}
            >
              Opções do workflow
            </Button>
          </Section>
          <Section icon={Keyboard} title="Atalhos">
            {SHORTCUTS.map(([keys, text]) => (
              <Flex key={keys} justify="space-between" align="center" gap={8}>
                <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                  {text}
                </Typography.Text>
                <KeyCombo keys={keys.split('+')} />
              </Flex>
            ))}
          </Section>
        </Flex>
      </div>
    </>
  )
}

export function WfProps(props: WfPropsProps): React.JSX.Element | null {
  const {
    view,
    claude,
    selection,
    onGraph,
    onSelect,
    onRemove,
    onDuplicate,
    onOptions,
    locked,
    onReconnect,
    onConnect
  } = props
  const navigate = useNavigate()
  const graph = view.workflow.graph
  if (!selection) return <Summary {...props} />

  if (selection.kind === 'nodes')
    return (
      <>
        <Head icon={SquareDashedMousePointer} title={`${selection.ids.length} nós selecionados`} />
        <div className="ct-wf-panel-body">
          <Flex vertical gap={12}>
            <Typography.Text type="secondary">
              O Início fica de fora ao apagar ou copiar.
            </Typography.Text>
            <Flex gap={8} wrap="wrap">
              <Tooltip title="Ctrl+D">
                <Button icon={<CopyPlus {...ICON} />} onClick={onDuplicate}>
                  Duplicar
                </Button>
              </Tooltip>
              <Tooltip title="Delete">
                <Button danger icon={<Trash2 {...ICON} />} onClick={onRemove}>
                  Apagar os passos
                </Button>
              </Tooltip>
            </Flex>
          </Flex>
        </div>
      </>
    )

  if (selection.kind === 'edge') {
    const edge = graph.edges.find((e) => e.id === selection.id)
    if (!edge) return null
    const from = graph.nodes.find((n) => n.id === edge.source)
    const to = graph.nodes.find((n) => n.id === edge.target)
    const loop = edge.max_loops !== undefined
    return (
      <>
        <Head icon={loop ? Repeat : Spline} title={loop ? 'Laço' : 'Ligação'} />
        <div className="ct-wf-panel-body">
          <Flex vertical gap={14}>
            <Flex align="center" gap={8} wrap="wrap">
              <b>{from ? nodeTitle(from) : '?'}</b>
              {edge.output && <Tag variant="filled">{edge.output === 'sim' ? 'Sim' : 'Não'}</Tag>}
              <ArrowRight {...ICON} />
              <b>{to ? nodeTitle(to) : '?'}</b>
            </Flex>
            <Form layout="vertical" component="div">
              <F
                label="Destino"
                extra={
                  locked
                    ? 'Edição travada: destrave o canvas para mudar o destino.'
                    : 'Arraste a ponta da ligação até outro nó, ou escolha aqui. Uma saída leva a um destino só.'
                }
              >
                <Select
                  value={edge.target}
                  disabled={locked}
                  onChange={(target) => onReconnect(edge.id, target)}
                  popupMatchSelectWidth={false}
                  options={targetOptions(graph, (id) => reconnectRefusal(graph, edge, id))}
                />
              </F>
              {loop && (
                <F
                  label="Limite de voltas"
                  extra={`De 1 a ${MAX_LOOPS_LIMIT}. No limite, a execução pausa e avisa você: liberar mais voltas, seguir pela outra saída da Condição ou encerrar.`}
                >
                  <InputNumber
                    min={1}
                    max={MAX_LOOPS_LIMIT}
                    value={edge.max_loops}
                    suffix="voltas"
                    style={{ width: 160 }}
                    onChange={(v) =>
                      onGraph((g) => ({
                        ...g,
                        edges: g.edges.map((e) =>
                          e.id === edge.id ? { ...e, max_loops: Number(v) || 1 } : e
                        )
                      }))
                    }
                  />
                </F>
              )}
            </Form>
            <Button
              danger
              icon={<Trash2 {...ICON} />}
              onClick={onRemove}
              style={{ alignSelf: 'start' }}
            >
              Apagar ligação
            </Button>
          </Flex>
        </div>
      </>
    )
  }

  const node = graph.nodes.find((n) => n.id === selection.id)
  if (!node) return null
  const issues = view.issues.filter((i) => i.node_id === node.id)
  return (
    <>
      <Head
        icon={NODE_ICONS[node.type]}
        title={NODE_LABELS[node.type] + (node.type === 'inicio' ? '' : ` · ${nodeTitle(node)}`)}
      />
      <div className="ct-wf-panel-body">
        {issues.map((i, n) => (
          <Alert
            key={n}
            type={i.level === 'erro' ? 'error' : 'warning'}
            showIcon
            title={i.message}
            style={{ marginBottom: 8, overflowWrap: 'anywhere' }}
          />
        ))}
        <NodeForm
          node={node}
          view={view}
          claude={claude}
          set={(patch) => onGraph((g) => updateNode(g, node.id, patch))}
          setGraph={onGraph}
          select={onSelect}
          open={(route) => void navigate(route)}
          onOptions={onOptions}
          dir={workflowDir(view, props.projects)[0]}
        />
        {node.type !== 'fim' && (
          <NodeLinks graph={graph} node={node} locked={locked} onConnect={onConnect} />
        )}
        {node.type !== 'inicio' && (
          <>
            <Divider style={{ margin: '8px 0 12px' }} />
            <Flex gap={8} wrap="wrap">
              <Tooltip title="Ctrl+D">
                <Button icon={<CopyPlus {...ICON} />} onClick={onDuplicate}>
                  Duplicar
                </Button>
              </Tooltip>
              <Tooltip title="Delete">
                <Button danger icon={<Trash2 {...ICON} />} onClick={onRemove}>
                  Apagar nó
                </Button>
              </Tooltip>
            </Flex>
          </>
        )}
      </div>
    </>
  )
}

function targetOptions(
  graph: WorkflowGraph,
  refusal: (id: string) => string | null
): { value: string; title: string; 'aria-label': string; disabled: boolean; label: ReactNode }[] {
  return graph.nodes.map((n) => {
    const why = refusal(n.id)
    const name = `${NODE_LABELS[n.type]} · ${nodeTitle(n)}`
    const title = why ? `${name}: ${why}` : name
    return {
      value: n.id,
      title,
      'aria-label': title,
      disabled: !!why,
      label: (
        <span className="ct-ellipsis" style={{ display: 'block', maxWidth: 320 }}>
          {name}
          {why && <span style={{ color: 'var(--ant-color-text-tertiary)' }}> · {why}</span>}
        </span>
      )
    }
  })
}

function NodeLinks({
  graph,
  node,
  locked,
  onConnect
}: {
  graph: WorkflowGraph
  node: WorkflowNode
  locked: boolean
  onConnect: (connection: Connection) => void
}): React.JSX.Element {
  const outputs = hasBranches(node) ? (['sim', 'nao'] as const) : [undefined]
  return (
    <Form layout="vertical" component="div">
      {outputs.map((output) => {
        const conn = { source: node.id, ...(output ? { output } : {}) }
        const current = graph.edges.find(
          (e) => e.source === node.id && (e.output ?? undefined) === output
        )
        return (
          <F
            key={output ?? 'saida'}
            label={output ? `${output === 'sim' ? 'Sim' : 'Não'}: ligar a` : 'Ligar a'}
            extra={
              locked
                ? 'Edição travada: destrave o canvas para ligar.'
                : 'Ou arraste da alça de saída até outro nó.'
            }
          >
            <Select
              value={current?.target}
              placeholder="Escolha o próximo nó"
              disabled={locked}
              onChange={(target: string) => onConnect({ ...conn, target })}
              popupMatchSelectWidth={false}
              options={targetOptions(graph, (id) => {
                if (id === current?.target) return null
                const check = canConnect(graph, { ...conn, target: id })
                return check.ok ? null : check.reason
              })}
            />
          </F>
        )
      })}
    </Form>
  )
}

interface NodeFormProps {
  node: WorkflowNode
  view: WfView
  claude: UseClaudeAgentsReturn
  set: (patch: Partial<WorkflowNode>) => void
  setGraph: (update: (graph: WorkflowGraph) => WorkflowGraph) => void
  select: (selection: Selection) => void
  open: (route: string) => void
  onOptions: () => void
  dir: string
}

function NodeForm({
  node,
  view,
  claude,
  set,
  setGraph,
  select,
  open,
  onOptions,
  dir
}: NodeFormProps): React.JSX.Element {
  const { message } = App.useApp()
  const { workflow: wf, team, agents, skills, members } = view
  const graph = wf.graph
  const member = node.type === 'membro' ? members.find((m) => m.id === node.member_id) : undefined
  const agent = agents.find(
    (a) => a.id === (node.type === 'agente' ? node.agent_id : member?.agent_id)
  )
  const session = view.sessions.get(node.id)
  const setRunner = (patch: Partial<WorkflowNode>, next: Agent | undefined): void => {
    const { kept, dropped } = splitExtras(node.skill_ids, next?.skill_ids)
    if (!next || dropped.length === 0) return set(patch)
    set({ ...patch, skill_ids: kept })
    const names = dropped.map((id) => skills.find((s) => s.id === id)?.name ?? `#${id}`)
    const many = names.length > 1
    const list = new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(names)
    message.info(
      `${list} já ${many ? 'vêm' : 'vem'} do agente ${next.name}: ${many ? 'saíram' : 'saiu'} das skills deste passo`
    )
  }

  if (node.type === 'inicio') {
    const t = startTrigger(wf, view.entryTeam)
    const TriggerIcon = TRIGGER_ICONS[t.kind]
    return (
      <Flex vertical gap={16}>
        <Typography.Text type="secondary">
          O Início nasce com o workflow e não pode ser apagado. O gatilho fica nas opções do
          workflow; o nó só mostra qual é.
        </Typography.Text>
        <Field label="Gatilho">
          <Flex gap={6} align="center" style={{ minWidth: 0 }}>
            <TriggerIcon {...ICON} style={{ flex: 'none' }} />
            <Typography.Text ellipsis={{ tooltip: t.text }}>{t.text}</Typography.Text>
          </Flex>
        </Field>
        <Button
          icon={<CalendarClock {...ICON} />}
          onClick={onOptions}
          style={{ alignSelf: 'start' }}
        >
          Mudar gatilho
        </Button>
        <Section icon={Braces} title="Variáveis da entrada">
          {[
            ['{{entrada}}', 'Texto digitado ao rodar'],
            ['{{task.nome}}', 'Nome da task, quando roda pela task'],
            ['{{task.notas}}', 'Notas da task em Markdown']
          ].map(([v, d]) => (
            <Flex key={v} gap={8} align="baseline">
              <span className="ct-wf-mono">{v}</span>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {d}
              </Typography.Text>
            </Flex>
          ))}
        </Section>
      </Flex>
    )
  }

  const title = (
    <F label="Título">
      <Input
        value={node.title ?? ''}
        placeholder={NODE_LABELS[node.type]}
        onChange={(e) => set({ title: e.target.value })}
      />
    </F>
  )

  const vars = ['{{anterior}}', '{{entrada}}', '{{task.nome}}', '{{task.notas}}']
  const refs = graph.nodes.filter(
    (n) => (isStep(n) || n.type === 'pergunta' || n.type === 'comando') && n.id !== node.id
  )
  const insert = (v: string): void => {
    const p = node.prompt ?? ''
    set({ prompt: p + (!p || p.endsWith(' ') ? '' : ' ') + v })
  }
  const question = node.type === 'pergunta'
  const prompt = (isStep(node) || question) && (
    <F
      label={question ? 'Pergunta' : 'Prompt'}
      extra={question ? 'As variáveis viram texto antes de a pergunta chegar a você.' : undefined}
    >
      <Input.TextArea
        autoSize={question ? { minRows: 3, maxRows: 8 } : { minRows: 4, maxRows: 10 }}
        value={node.prompt ?? ''}
        status={node.prompt?.trim() ? undefined : 'error'}
        placeholder={
          question ? 'Ex.: Publicar a release {{entrada}}?' : 'O que este passo deve fazer'
        }
        onChange={(e) => set({ prompt: e.target.value })}
      />
      <Flex gap={4} wrap="wrap" style={{ marginTop: 6 }}>
        {vars.map((v) => (
          <Tooltip key={v} title="Inserir variável">
            <Tag variant="filled" className="ct-wf-var" onClick={() => insert(v)}>
              {v}
            </Tag>
          </Tooltip>
        ))}
        {refs.map((n) => (
          <Tooltip key={n.id} title={`Saída de ${nodeTitle(n)}`}>
            <Tag
              variant="filled"
              className="ct-wf-var"
              onClick={() => insert(`{{no.${outputKey(n)}.saida}}`)}
            >
              {`{{no.${outputKey(n)}.saida}}`}
            </Tag>
          </Tooltip>
        ))}
      </Flex>
    </F>
  )

  const inherited = effectiveModel(
    node,
    { agent: agent?.model, workflow: wf.default_model, team: team?.default_model },
    false
  )
  const suggestion = suggestModel(node)
  const suggested = suggestion && modelLabel(suggestion.model)
  const showSuggestion =
    !!suggestion && suggested !== (node.model ? modelLabel(node.model) : inherited.model)
  const model = isStep(node) && (
    <F
      label="Modelo"
      extra={modelHint(node.model, 'Vazio herda na ordem: agente, tarefa, workflow, time.')}
    >
      <ModelField
        key={`${node.id}${node.model ?? ''}`}
        value={node.model ?? null}
        placeholder={`Herdar: ${inherited.model} ${inherited.from}`}
        onCommit={(model) => set({ model })}
      />
      {showSuggestion && (
        <div className="ct-wf-sug">
          <WandSparkles {...ICON} size={13} />
          <span title={`Para ${suggestion.kind}, sugerimos ${suggested}`}>
            Para {suggestion.kind}, sugerimos {suggested}
          </span>
          <Button
            size="small"
            type="link"
            aria-label={`Usar ${suggested}`}
            style={{ padding: 0, height: 'auto', flex: 'none' }}
            onClick={() => {
              set({ model: suggestion.model })
              message.success(`Modelo do passo: ${suggested}`)
            }}
          >
            Usar
          </Button>
        </div>
      )}
    </F>
  )
  const output: WorkflowNodeOutput = node.output ?? { kind: 'texto' }
  const fields: WorkflowOutputField[] = output.fields?.length
    ? output.fields
    : [{ name: 'resumo', type: 'texto' }]
  const setOutput = (patch: Partial<WorkflowNodeOutput>): void =>
    set({ output: { ...output, ...patch } })
  const fieldOk = (f: WorkflowOutputField, i: number): boolean =>
    OUTPUT_FIELD_NAME.test(f.name) && fields.findIndex((g) => g.name === f.name) === i
  const setField = (i: number, patch: Partial<WorkflowOutputField>): void =>
    setOutput({ fields: fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) })
  const teamTurns = resolveMaxTurns({ type: node.type }, team)
  const tuning = isStep(node) && (
    <>
      <F label="Esforço" extra={EFFORT_HINT[node.effort ?? 'padrao']}>
        <Segmented<WorkflowEffort | 'padrao'>
          block
          aria-label="Esforço"
          value={node.effort ?? 'padrao'}
          options={EFFORT_OPTIONS}
          onChange={(v) => set({ effort: v === 'padrao' ? null : v })}
        />
      </F>
      <F
        label="Limite de turnos"
        extra={
          node.max_turns
            ? 'No limite, o passo para e conta como falhou.'
            : teamTurns
              ? `Vazio, vale o do time: ${turns(teamTurns)}.`
              : 'Vazio, sem limite.'
        }
      >
        <InputNumber
          min={1}
          max={500}
          precision={0}
          value={node.max_turns ?? null}
          placeholder="Sem limite"
          suffix="turnos"
          onChange={(v) => set({ max_turns: v || null })}
          style={{ width: 180 }}
        />
      </F>
      <F
        label="Formato da saída"
        extra={
          output.kind === 'json'
            ? 'O próximo passo recebe só estes campos.'
            : wf.short_output
              ? 'Uma resposta curta para o próximo passo.'
              : 'A resposta inteira vai para o próximo passo.'
        }
      >
        <Flex vertical gap={8} style={{ minWidth: 0 }}>
          <Segmented<WorkflowNodeOutput['kind']>
            block
            aria-label="Formato da saída"
            value={output.kind}
            onChange={(kind) => setOutput({ kind, fields })}
            options={[
              {
                value: 'texto',
                icon: <AlignLeft {...ICON} />,
                label: wf.short_output ? 'Texto curto' : 'Texto'
              },
              { value: 'json', icon: <Braces {...ICON} />, label: 'JSON' }
            ]}
          />
          {output.kind === 'json' && (
            <div className="ct-wf-schema" role="group" aria-label="Campos do JSON">
              {fields.map((f, i) => (
                <div key={i} className="ct-wf-schema-row">
                  <Input
                    size="small"
                    className="ct-wf-mono"
                    value={f.name}
                    maxLength={64}
                    placeholder="campo"
                    status={fieldOk(f, i) ? undefined : 'error'}
                    aria-label={`Nome do campo ${i + 1}`}
                    onChange={(e) => setField(i, { name: e.target.value })}
                  />
                  <Select
                    size="small"
                    value={f.type}
                    options={OUTPUT_FIELD_TYPES}
                    aria-label={`Tipo do campo ${f.name || i + 1}`}
                    onChange={(type) => setField(i, { type })}
                    popupMatchSelectWidth={false}
                  />
                  <Tooltip
                    title={fields.length === 1 ? 'O JSON precisa de um campo' : 'Tirar campo'}
                  >
                    <Button
                      size="small"
                      type="text"
                      aria-label={`Tirar o campo ${f.name || i + 1}`}
                      icon={<X {...ICON} />}
                      disabled={fields.length === 1}
                      onClick={() => setOutput({ fields: fields.filter((_, j) => j !== i) })}
                    />
                  </Tooltip>
                </div>
              ))}
              {fields.some((f) => fields.filter((g) => g.name === f.name).length > 1) && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  Cada campo precisa de um nome diferente.
                </Typography.Text>
              )}
              {fields.some((f) => !OUTPUT_FIELD_NAME.test(f.name)) && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  Nome de campo: letras minúsculas, números e _, sem começar por número.
                </Typography.Text>
              )}
              <Button
                size="small"
                type="dashed"
                icon={<Plus {...ICON} />}
                style={{ alignSelf: 'start' }}
                disabled={fields.length >= MAX_OUTPUT_FIELDS}
                title={
                  fields.length >= MAX_OUTPUT_FIELDS
                    ? `O JSON vai até ${MAX_OUTPUT_FIELDS} campos`
                    : undefined
                }
                onClick={() =>
                  setOutput({ fields: [...fields, { name: freeFieldName(fields), type: 'texto' }] })
                }
              >
                Adicionar campo
              </Button>
            </div>
          )}
          {wf.short_output && (
            <div className="ct-wf-longout">
              <FileText {...ICON} />
              <span>
                O material longo vai para{' '}
                <span className="ct-wf-mono">passos/{node.id}-&lt;passo&gt;.md</span>, na pasta da
                execução.
              </span>
            </div>
          )}
        </Flex>
      </F>
    </>
  )

  const owner = session?.owner ? nodeTitle(session.owner) : ''
  const sessionText = !session
    ? null
    : session.opens
      ? 'Primeiro passo: abre a sessão.'
      : session.mode === 'continuar'
        ? `Continua a sessão aberta por ${owner} (--resume).`
        : session.mode === 'bifurcar'
          ? `Parte da conversa de ${owner} sem alterá-la (--fork-session).`
          : 'Começa uma conversa limpa; a saída anterior chega por {{anterior}}.'
  const sessionField = node.type !== 'membro' && isStep(node) && (
    <F label="Sessão do Claude Code" extra={sessionText}>
      <Select
        value={node.session ?? 'padrao'}
        onChange={(v) => set({ session: v })}
        style={{ width: '100%' }}
        options={[
          {
            value: 'padrao',
            label: `Padrão do workflow · ${wf.session_mode === 'nova' ? 'nova sessão' : 'sessão única'}`
          },
          { value: 'continuar', label: 'Continuar a sessão anterior' },
          { value: 'nova', label: 'Nova sessão' },
          { value: 'bifurcar', label: 'Bifurcar a sessão anterior' }
        ]}
      />
    </F>
  )
  const agentNote = session?.agentNote && (
    <Alert
      type="info"
      showIcon
      icon={<Info {...ICON} />}
      style={{ marginBottom: 14 }}
      title="Agente diferente na mesma sessão"
      description={`O Claude Code não troca de agente no meio de uma conversa. Aqui, as instruções de ${agent?.name ?? 'este agente'} vão no início do prompt e as ferramentas dele valem por flag. Para começar limpo, use Nova sessão ou Bifurcar.`}
    />
  )

  if (node.type === 'agente') {
    const option = (a: Agent): AgentOption => ({ value: a.id, label: a.name })
    const groups = [
      {
        label: `Do time ${team?.name ?? ''}`,
        options: agents.filter((a) => team && a.team_id === team.id).map(option)
      },
      {
        label: 'Globais',
        options: agents.filter((a) => a.team_id === null && a.source === 'local').map(option)
      },
      {
        label: 'Do Claude Code',
        options: claudeAgentOptions(
          agents.filter((a) => a.source === 'claude'),
          claude.pending
        )
      }
    ].filter((g) => g.options.length)
    return (
      <Form layout="vertical" component="div">
        {title}
        <F label="Agente">
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            placeholder="Escolha o agente"
            value={agent?.id}
            status={agent ? undefined : 'error'}
            loading={claude.busy}
            disabled={claude.busy}
            style={{ width: '100%' }}
            options={groups}
            onChange={(value: number | string) => {
              const keep = node.title?.trim() && node.title !== agent?.name
              const pick = (next: Agent): void =>
                setRunner({ agent_id: next.id, ...(keep ? {} : { title: next.name }) }, next)
              if (typeof value === 'string') {
                void claude
                  .adopt(value.slice(CLAUDE_AGENT.length))
                  .then((next) => next && pick(next))
                return
              }
              const next = agents.find((a) => a.id === value)
              if (next) pick(next)
            }}
          />
          {agent && (
            <Button
              type="link"
              size="small"
              icon={<ExternalLink {...ICON} />}
              style={{ paddingInline: 0, marginTop: 4 }}
              onClick={() => open(catalogRoute('agents', agent))}
            >
              Abrir agente{agent.source === 'claude' ? ' (só leitura)' : ''}
            </Button>
          )}
        </F>
        {prompt}
        {model}
        {tuning}
        {sessionField}
        {agentNote}
        <SkillsField
          own={agent?.skill_ids ?? []}
          extras={node.skill_ids ?? []}
          skills={skills}
          teamId={wf.team_id}
          onChange={(ids) => set({ skill_ids: ids })}
        />
      </Form>
    )
  }

  if (node.type === 'membro') {
    const chief = members.find((m) => m.id === member?.reports_to_member_id)
    const below = member ? members.filter((m) => m.reports_to_member_id === member.id) : []
    const supportNames = (member?.support_agents ?? [])
      .map((s) => agents.find((a) => a.id === s.agent_id)?.name)
      .filter(Boolean)
      .join(', ')
    return (
      <Form layout="vertical" component="div">
        <Alert
          type="info"
          showIcon
          icon={<UserRound {...ICON} />}
          style={{ marginBottom: 14 }}
          title="Membro, não Agente"
          description="O nó Membro roda o agente do cargo com a identidade do organograma (cargo, chefe e quem está abaixo) e, se puder, delega. O nó Agente roda só o agente, sem cargo, e não delega."
        />
        <F label="Membro">
          <Select
            showSearch={{ optionFilterProp: 'label' }}
            placeholder="Escolha o membro"
            value={member?.id}
            status={member ? undefined : 'error'}
            style={{ width: '100%' }}
            options={members
              .filter((m) => m.team_id === wf.team_id)
              .map((m) => ({ value: m.id, label: m.role }))}
            onChange={(id: number) => {
              const next = members.find((m) => m.id === id)
              const keep = node.title?.trim() && node.title !== member?.role
              setRunner(
                { member_id: id, ...(keep ? {} : { title: next?.role }) },
                agents.find((a) => a.id === next?.agent_id)
              )
            }}
          />
          {member && (
            <Button
              type="link"
              size="small"
              icon={<Network {...ICON} size={12} />}
              onClick={() => open(`/teams/${member.team_id}?member=${member.id}`)}
              style={{ paddingInline: 0, marginTop: 4 }}
            >
              Abrir no organograma
            </Button>
          )}
        </F>
        {member && (
          <div className="ct-wf-box">
            <Field label="Agente principal">
              {agent ? (
                <Button
                  type="link"
                  size="small"
                  icon={<Bot {...ICON} />}
                  style={{ paddingInline: 0, maxWidth: '100%' }}
                  onClick={() => open(catalogRoute('agents', agent))}
                >
                  <Typography.Text ellipsis={{ tooltip: agent.name }} style={{ color: 'inherit' }}>
                    {agent.name}
                  </Typography.Text>
                </Button>
              ) : (
                <Typography.Text type="secondary">Sem agente</Typography.Text>
              )}
            </Field>
            {supportNames && (
              <Field label="Apoio">
                <Flex gap={6} align="center" style={{ minWidth: 0 }}>
                  <BotMessageSquare {...ICON} style={{ flex: 'none' }} />
                  <Typography.Text ellipsis={{ tooltip: supportNames }}>
                    {supportNames}
                  </Typography.Text>
                </Flex>
              </Field>
            )}
            <Field label="Reporta a">
              {chief ? (
                <Typography.Text ellipsis={{ tooltip: chief.role }}>{chief.role}</Typography.Text>
              ) : (
                <span>
                  <Crown {...ICON} style={{ verticalAlign: -2 }} /> Líder do time
                </span>
              )}
            </Field>
            <Field label="Delega">
              {member.can_delegate && below.length ? (
                <Typography.Text ellipsis={{ tooltip: below.map((m) => m.role).join(', ') }}>
                  Só a {below.map((m) => m.role).join(', ')}
                </Typography.Text>
              ) : (
                <Typography.Text type="secondary">Não delega</Typography.Text>
              )}
            </Field>
            {member.can_delegate && below.length > 0 && team && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                Limites do time: até {team.max_delegation_depth} níveis,{' '}
                {team.max_delegations_per_run} delegações
                {team.max_step_turns ? `, ${turns(team.max_step_turns)} por passo` : ''} e{' '}
                {team.run_budget_usd > 0
                  ? `${formatUsd(team.run_budget_usd)} por execução`
                  : 'sem teto de gasto'}
                .
              </Typography.Text>
            )}
          </div>
        )}
        {title}
        {prompt}
        {model}
        {tuning}
        <F label="Sessão do Claude Code">
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            <MessagesSquare {...ICON} style={{ verticalAlign: -2 }} /> Cada membro tem a própria
            sessão na execução. Numa volta do laço, ele começa uma sessão nova e recebe um resumo do
            que já entregou; só continua a dele se você escolher. O contexto entre membros passa
            pelo texto.
          </Typography.Text>
        </F>
        <SkillsField
          own={agent?.skill_ids ?? []}
          fromSupport={supportSkills(member, agents)}
          extras={node.skill_ids ?? []}
          skills={skills}
          teamId={wf.team_id}
          onChange={(ids) => set({ skill_ids: ids })}
        />
      </Form>
    )
  }

  if (node.type === 'instrucao')
    return (
      <Form layout="vertical" component="div">
        {title}
        <Alert
          type="info"
          showIcon
          icon={<Info {...ICON} />}
          style={{ marginBottom: 14 }}
          title="Sem agente da Pamis"
          description="Use para pedir uma skill ou um subagente que já existem no Claude Code, ou uma ferramenta: “Use a skill ship…”, “Use o subagente code-reviewer…”."
        />
        {prompt}
        {model}
        {tuning}
        {sessionField}
      </Form>
    )

  const outsField = (
    <F label="Saídas">
      <Flex vertical gap={8}>
        {(['sim', 'nao'] as const).map((out) => {
          const edge = graph.edges.find((e) => e.source === node.id && e.output === out)
          const to = edge && graph.nodes.find((n) => n.id === edge.target)
          return (
            <Flex key={out} align="center" gap={8} wrap="wrap">
              {out === 'sim' ? <Check {...ICON} /> : <X {...ICON} />}
              <span style={{ width: 30 }}>{out === 'sim' ? 'Sim' : 'Não'}</span>
              <ArrowRight {...ICON} />
              {to ? (
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 0 }}
                  onClick={() => select({ kind: 'node', id: to.id })}
                >
                  <Typography.Text
                    ellipsis={{ tooltip: nodeTitle(to) }}
                    style={{ color: 'inherit', maxWidth: 180 }}
                  >
                    {nodeTitle(to)}
                  </Typography.Text>
                </Button>
              ) : (
                <Typography.Text type="danger" style={{ fontSize: 13 }}>
                  solta: puxe a saída até um nó
                </Typography.Text>
              )}
              {edge?.max_loops !== undefined && (
                <Tag
                  variant="filled"
                  icon={<Repeat {...ICON} size={12} />}
                  style={{ cursor: 'pointer' }}
                  onClick={() => select({ kind: 'edge', id: edge.id })}
                >
                  laço até {edge.max_loops}×
                </Tag>
              )}
            </Flex>
          )
        })}
      </Flex>
    </F>
  )

  if (node.type === 'pergunta') {
    const ref = `{{no.${node.id}.saida}}`
    const texto = node.ask === 'texto'
    return (
      <Form layout="vertical" component="div">
        {title}
        <Alert
          type="info"
          showIcon
          icon={<BellRing {...ICON} />}
          style={{ marginBottom: 14 }}
          title="A execução para e pergunta a você"
          description="A pergunta chega no Feed; só você responde, no app ou por um cliente MCP. O tempo esperando não conta no limite do passo. Pode fechar o app: a pergunta fica guardada e a execução segue quando você responder."
        />
        <F
          label="Tipo de resposta"
          extra={
            texto
              ? 'Você escreve a resposta. Uma saída só.'
              : 'Dois botões, Confirmar e Negar. Confirmar segue por Sim; Negar, por Não.'
          }
        >
          <Segmented
            block
            value={node.ask ?? 'confirmar'}
            onChange={(v: WorkflowAskKind) => setGraph((g) => setQuestionAsk(g, node.id, v))}
            options={[
              { value: 'confirmar', icon: <SquareCheck {...ICON} />, label: 'Confirmar ou negar' },
              { value: 'texto', icon: <TextCursorInput {...ICON} />, label: 'Texto' }
            ]}
          />
        </F>
        {prompt}
        <F
          label="Prazo"
          extra={
            node.deadline_minutes
              ? texto
                ? 'Sem resposta no prazo, a pergunta expira e a execução termina como falhou.'
                : 'Sem resposta no prazo, a pergunta expira e a execução segue por Não.'
              : 'Espera até você responder, mesmo com o app fechado.'
          }
        >
          <Select
            value={node.deadline_minutes ?? 0}
            onChange={(v: number) => set({ deadline_minutes: v || null })}
            options={
              node.deadline_minutes &&
              !DEADLINE_OPTIONS.some((o) => o.value === node.deadline_minutes)
                ? [
                    ...DEADLINE_OPTIONS,
                    {
                      value: node.deadline_minutes,
                      label: deadlineText(node.deadline_minutes).replace('Expira em ', '')
                    }
                  ]
                : DEADLINE_OPTIONS
            }
            style={{ width: '100%' }}
          />
        </F>
        <F label="Saída" extra="Use nos próximos passos para levar a resposta adiante.">
          <Flex align="center" gap={8} wrap="wrap">
            <Tag variant="filled" className="ct-wf-var">
              {ref}
            </Tag>
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              {texto ? 'o texto que você escreveu' : 'Sim ou Não'}
            </Typography.Text>
          </Flex>
        </F>
        {!texto && outsField}
      </Form>
    )
  }

  if (node.type === 'comando') {
    const key = outputKey(node)
    const badKey = !OUTPUT_VAR_PATTERN.test(key)
      ? 'Use só letras minúsculas, números e hífen.'
      : graph.nodes.some((n) => n.id !== node.id && (n.id === key || outputKey(n) === key))
        ? 'Outro nó já usa este nome.'
        : null
    const danger = !!node.command && dangerousCommand(node.command) !== null
    return (
      <Form layout="vertical" component="div">
        {title}
        <Typography.Text
          type="secondary"
          style={{ display: 'block', fontSize: 13, marginBottom: 14 }}
        >
          Roda sem modelo: não gasta tokens.
        </Typography.Text>
        <F
          label="Comando"
          extra={
            <span className="ct-wf-longout">
              <Folder {...ICON} />
              <span>
                Roda na pasta da execução: <span className="ct-wf-mono">{dir}</span>
              </span>
            </span>
          }
        >
          <Input.TextArea
            className="ct-wf-mono"
            autoSize={{ minRows: 2, maxRows: 6 }}
            value={node.command ?? ''}
            status={!node.command?.trim() ? 'error' : danger ? 'warning' : undefined}
            placeholder="npm run test"
            aria-label="Comando"
            onChange={(e) => set({ command: e.target.value })}
          />
        </F>
        <Alert
          type={danger ? 'warning' : 'info'}
          showIcon
          icon={danger ? <TriangleAlert {...ICON} /> : <ShieldCheck {...ICON} />}
          style={{ marginBottom: 14, overflowWrap: 'anywhere' }}
          title={danger ? 'Este comando apaga ou reescreve' : 'Comando que apaga pede confirmação'}
          description={
            danger
              ? 'A execução para neste passo e pede sua confirmação no Feed, a cada vez, mesmo com acesso total.'
              : 'rm -rf, git reset --hard, push forçado e parecidos param a execução e pedem sua confirmação no Feed.'
          }
        />
        <F
          label="Tempo limite"
          extra="Passou do tempo, o comando é interrompido e conta como falhou."
        >
          <Space.Compact style={{ width: 150 }}>
            <InputNumber
              aria-label="Tempo limite em minutos"
              min={1}
              max={COMMAND_TIMEOUT_MAX_MINUTES}
              precision={0}
              value={node.timeout_minutes ?? COMMAND_TIMEOUT_DEFAULT_MINUTES}
              onChange={(v) => set({ timeout_minutes: v ?? COMMAND_TIMEOUT_DEFAULT_MINUTES })}
              style={{ width: '100%', fontVariantNumeric: 'tabular-nums' }}
            />
            <Space.Addon>min</Space.Addon>
          </Space.Compact>
        </F>
        <F
          label="Saída"
          extra={badKey ?? 'Recebe o fim da saída do comando. Use nos próximos passos.'}
        >
          <Space.Compact style={{ width: '100%' }}>
            <Space.Addon className="ct-wf-mono">{'{{no.'}</Space.Addon>
            <Input
              className="ct-wf-mono"
              value={key}
              status={badKey ? 'error' : undefined}
              aria-label="Nome da variável que recebe a saída"
              onChange={(e) => set({ output_var: e.target.value.trim() || undefined })}
            />
            <Space.Addon className="ct-wf-mono">{'.saida}}'}</Space.Addon>
          </Space.Compact>
        </F>
        <F
          label="Código de saída"
          extra="Ligue a uma Condição por regra, “O passo anterior deu certo”, para seguir por Sim ou Não."
        >
          <Flex vertical gap={4}>
            <span>
              <CircleCheck {...ICON} style={{ verticalAlign: -2 }} /> 0: deu certo
            </span>
            <span>
              <CircleX {...ICON} style={{ verticalAlign: -2 }} /> Outro: falhou
            </span>
          </Flex>
        </F>
      </Form>
    )
  }

  if (node.type === 'condicao') {
    const c: WorkflowCondition = node.condition ?? { type: 'regra', rule: null }
    const inEdge = graph.edges.find((e) => e.target === node.id && e.max_loops === undefined)
    const prevCommand = graph.nodes.find((n) => n.id === inEdge?.source && n.type === 'comando')
    return (
      <Form layout="vertical" component="div">
        {title}
        <F label="Tipo">
          <Segmented
            block
            value={c.type}
            onChange={(v) =>
              set({
                condition:
                  v === 'ia' ? { type: 'ia', criterion: '' } : { type: 'regra', rule: 'deu_certo' }
              })
            }
            options={[
              { value: 'regra', icon: <ListFilter {...ICON} />, label: 'Regra pronta' },
              { value: 'ia', icon: <Sparkles {...ICON} />, label: 'Por IA' }
            ]}
          />
        </F>
        {c.type === 'regra' ? (
          <>
            <F
              label="Regra"
              extra={
                prevCommand && (c.rule === 'deu_certo' || c.rule === 'falhou')
                  ? `Pelo código de saída de ${nodeTitle(prevCommand)}: 0 é deu certo, outro é falhou.`
                  : undefined
              }
            >
              <Select
                value={c.rule}
                options={CONDITION_RULES}
                onChange={(rule) => set({ condition: { ...c, rule } })}
                style={{ width: '100%' }}
              />
            </F>
            {(c.rule === 'contem' || c.rule === 'regex') && (
              <F
                label={c.rule === 'regex' ? 'Regex' : 'Texto'}
                extra="Olha a saída do passo anterior. Maiúsculas e minúsculas contam."
              >
                <Input
                  className={c.rule === 'regex' ? 'ct-wf-mono' : undefined}
                  value={c.value ?? ''}
                  status={c.value?.trim() ? undefined : 'error'}
                  placeholder={c.rule === 'regex' ? '^APROVADO' : 'APROVADO'}
                  onChange={(e) => set({ condition: { ...c, value: e.target.value } })}
                />
              </F>
            )}
          </>
        ) : (
          <>
            <F
              label="Critério"
              extra="A IA lê a saída do passo anterior e escolhe Sim ou Não. É uma chamada curta."
            >
              <Input.TextArea
                autoSize={{ minRows: 2, maxRows: 6 }}
                value={c.criterion}
                status={c.criterion.trim() ? undefined : 'error'}
                placeholder="Ex.: O revisor aprovou o diff sem pedir mudanças?"
                onChange={(e) => set({ condition: { type: 'ia', criterion: e.target.value } })}
              />
            </F>
            <F
              label="Modelo"
              extra={modelHint(node.model, 'Vazio usa o Haiku 5.5, o mais barato.')}
            >
              <ModelField
                key={node.id}
                value={node.model ?? null}
                placeholder="Haiku 5.5"
                onCommit={(model) => set({ model })}
              />
            </F>
          </>
        )}
        {outsField}
      </Form>
    )
  }

  return (
    <Form layout="vertical" component="div">
      {title}
      <F
        label="Resultado"
        extra={
          node.result === 'falhou'
            ? 'Use num ramo de erro: a execução termina marcada como falhou e você é avisado.'
            : 'A execução termina como concluída.'
        }
      >
        <Segmented
          block
          value={node.result ?? 'ok'}
          onChange={(v: WorkflowEndResult) => set({ result: v })}
          options={[
            { value: 'ok', icon: <CircleCheck {...ICON} />, label: 'Ok' },
            { value: 'falhou', icon: <CircleX {...ICON} />, label: 'Falhou' }
          ]}
        />
      </F>
    </Form>
  )
}
