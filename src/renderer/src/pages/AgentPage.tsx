import { useRef, useState } from 'react'
import { Alert, App, AutoComplete, Button, Dropdown, Flex, Select, Tooltip, Typography } from 'antd'
import {
  Bot,
  BotMessageSquare,
  CopyPlus,
  Ellipsis,
  Lock,
  Plus,
  Puzzle,
  SlidersHorizontal,
  Trash2,
  TriangleAlert,
  UserRound,
  UsersRound,
  Waypoints,
  X
} from 'lucide-react'
import { TeamSelect } from '@renderer/components/teams/TeamSelect'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { Agent, AgentSkill, AgentUsage, ClaudeItem } from '@shared/types'
import { COMMON_TOOLS } from '@shared/allowedTools'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { Field, Section } from '@renderer/components/shell/SectionHeader'
import { useAgents } from '@renderer/hooks/useAgents'
import { useSkills } from '@renderer/hooks/useSkills'
import { usePackages } from '@renderer/hooks/usePackages'
import { useCatalogItem } from '@renderer/hooks/useCatalogItem'
import { useCatalogSync } from '@renderer/components/workflow/useCatalogSync'
import { useLeaveGuard } from '@renderer/components/workflow/useLeaveGuard'
import { useClaudeDiscovery } from '@renderer/hooks/useWorkflows'
import { useWindowFocus } from '@renderer/hooks/useWindowFocus'
import {
  CLAUDE_ITEM,
  NEW_ITEM,
  catalogRoute,
  catalogRows,
  catalogTabRoute
} from '@renderer/components/workflow/catalog'
import { PackageModals } from '@renderer/components/packages/PackageModals'
import {
  CHANGED_ELSEWHERE,
  NOT_REGISTERED,
  exportMenuItem
} from '@renderer/components/packages/exportMenuItem'
import { useCatalogDelete } from '@renderer/components/workflow/catalogDelete'
import {
  CatalogHeader,
  CatalogLayout,
  CatalogMissing,
  CatalogWorkspace,
  ClaudeFileBody,
  ClaudeFileSection,
  ExternalChangeAlert,
  MarkdownEditor,
  SaveIndicator,
  UsageLink
} from '@renderer/components/workflow/CatalogEditor'
import { useSaveState } from '@renderer/components/workflow/useSaveState'
import type { TaskNotesEditorHandle } from '@renderer/components/editor/TaskNotesEditor'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

const getAgent = (id: number): Promise<Agent> => window.api.getAgent(id)

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

const MODEL_OPTIONS = [{ value: 'opus' }, { value: 'sonnet' }, { value: 'haiku' }]
const TOOL_OPTIONS = COMMON_TOOLS.map((value) => ({ value, label: value }))
const NEW_AGENT_TOOLS = ['Read', 'Grep', 'mcp__pamis']
const CLAUDE_SKILL = 'claude:'

type AgentDraft = Pick<
  Agent,
  | 'name'
  | 'description'
  | 'instructions'
  | 'model'
  | 'allowed_tools'
  | 'source'
  | 'skill_ids'
  | 'team_id'
> & { id: number | null }

const draftFromClaude = (item: ClaudeItem): AgentDraft => ({
  id: null,
  name: item.name,
  description: item.description,
  instructions: '',
  model: item.model,
  allowed_tools: [],
  source: 'claude',
  skill_ids: [],
  team_id: null
})

const NEW_DRAFT: AgentDraft = {
  id: null,
  name: '',
  description: '',
  instructions: '',
  model: null,
  allowed_tools: NEW_AGENT_TOOLS,
  source: 'local',
  skill_ids: [],
  team_id: null
}

export function AgentPage(): React.JSX.Element {
  const { id: param } = useParams()
  const [params] = useSearchParams()
  const { agents, usage } = useAgents()
  const skills = useSkills()
  const discovery = useClaudeDiscovery()

  const numericId = param && /^\d+$/.test(param) ? Number(param) : null
  const item = useCatalogItem(numericId, getAgent, 'o agente')
  const byId = item.data
  const [revision, setRevision] = useState(0)

  let draft: AgentDraft | undefined
  let claude: ClaudeItem | undefined
  if (param === NEW_ITEM) draft = NEW_DRAFT
  else if (param === CLAUDE_ITEM) {
    const name = params.get('name') ?? ''
    const found = discovery.found.agents.find((item) => item.name === name)
    claude = found
    draft =
      agents?.find((a) => a.source === 'claude' && a.external_name === name) ??
      (found ? draftFromClaude(found) : undefined)
  } else {
    draft = byId ?? undefined
    if (byId?.source === 'claude') {
      claude = discovery.found.agents.find((item) => item.name === byId.external_name)
    }
  }

  const fromClaude = param === CLAUDE_ITEM || byId?.source === 'claude'
  useWindowFocus(fromClaude ? () => void discovery.search() : null)

  const loading =
    !agents ||
    !skills ||
    (numericId !== null && byId === undefined) ||
    (param === CLAUDE_ITEM && discovery.searching)

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>
        {draft && agents && skills ? (
          <AgentEditor
            key={
              param === NEW_ITEM
                ? NEW_ITEM
                : `${draft.id ?? `${draft.name}:${draft.description}:${draft.model}`}:${revision}`
            }
            agent={draft}
            isNew={param === NEW_ITEM}
            path={claude?.path ?? null}
            project={claude?.project ?? null}
            agents={agents}
            skills={skills}
            foundSkills={discovery.found.skills}
            usage={draft.id === null ? undefined : usage.get(draft.id)}
            onReload={(remote) => {
              if (numericId !== null) item.mutate(remote as Agent)
              setRevision((n) => n + 1)
            }}
            onGone={() => item.mutate(null)}
          />
        ) : (
          <CatalogMissing kind="agents" loading={loading} />
        )}
      </PageContainer>
    </div>
  )
}

interface AgentEditorProps {
  agent: AgentDraft
  isNew: boolean
  path: string | null
  project: string | null
  agents: Agent[]
  skills: AgentSkill[]
  foundSkills: ClaudeItem[]
  usage: AgentUsage | undefined
  onReload: (remote: AgentDraft) => void
  onGone: () => void
}

function AgentEditor({
  agent,
  isNew,
  path,
  project,
  agents,
  skills,
  foundSkills,
  usage,
  onReload,
  onGone
}: AgentEditorProps): React.JSX.Element {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const save = useSaveState()
  const catalogDelete = useCatalogDelete()
  const packages = usePackages()
  const readOnly = agent.source === 'claude'
  const [name, setName] = useState(agent.name)
  const [description, setDescription] = useState(agent.description)
  const [model, setModel] = useState(agent.model ?? '')
  const [tools, setTools] = useState(agent.allowed_tools)
  const [skillIds, setSkillIds] = useState(agent.skill_ids)
  const [teamId, setTeamId] = useState(agent.team_id)
  const editorRef = useRef<TaskNotesEditorHandle>(null)
  const instructions = useRef(agent.instructions)
  const [creating, setCreating] = useState(false)
  const sync = useCatalogSync<AgentDraft>({
    initial: agent,
    local: (base) => ({
      ...base,
      name: name.trim(),
      description,
      model: model.trim() || null,
      allowed_tools: tools,
      skill_ids: skillIds,
      team_id: teamId
    }),
    get: getAgent,
    update: (id, patch) => window.api.updateAgent(id, patch),
    save,
    reload: onReload,
    gone: onGone
  })

  useLeaveGuard(sync.conflict, 'Este agente')

  const persist = (patch: Partial<Omit<Agent, 'id'>>): void => {
    if (isNew || readOnly) return
    void sync.write(patch)
  }

  const commitName = (): void => {
    const next = name.trim()
    if (isNew) return
    if (!next) setName(sync.base().name)
    else if (next !== sync.base().name) persist({ name: next })
  }

  const commitModel = (value: string): void => {
    const next = value.trim() || null
    if (next !== sync.base().model) persist({ model: next })
  }

  const keepMine = async (): Promise<void> => {
    sync.resolve(true)
    await editorRef.current?.flushSave()
    persist({
      name: name.trim() || sync.base().name,
      description,
      model: model.trim() || null,
      allowed_tools: tools,
      skill_ids: skillIds,
      team_id: teamId
    })
  }

  const changeSkills = (next: number[]): void => {
    setSkillIds(next)
    persist({ skill_ids: next })
  }

  const linkSkill = async (value: string): Promise<void> => {
    if (!value.startsWith(CLAUDE_SKILL)) {
      changeSkills([...skillIds, Number(value)])
      return
    }
    const external = value.slice(CLAUDE_SKILL.length)
    const found = foundSkills.find((item) => item.name === external)
    try {
      const created = await window.api.createSkill({
        name: external,
        description: found?.description ?? '',
        source: 'claude',
        external_name: external
      })
      changeSkills([...skillIds, created.id])
    } catch (error) {
      message.error(`Não consegui vincular a skill: ${errorMessage(error)}`)
    }
  }

  const create = async (): Promise<void> => {
    setCreating(true)
    try {
      await editorRef.current?.flushSave()
      await window.api.createAgent({
        name: name.trim(),
        description,
        model: model.trim() || null,
        allowed_tools: tools,
        skill_ids: skillIds,
        team_id: teamId,
        instructions: instructions.current
      })
      message.success(`Agente criado: ${name.trim()}`)
      void navigate(catalogTabRoute('agents'))
    } catch (error) {
      message.error(`Não consegui criar o agente: ${errorMessage(error)}`)
    } finally {
      setCreating(false)
    }
  }

  const stored = agent.id === null ? undefined : agents.find((a) => a.id === agent.id)

  const duplicate = async (): Promise<void> => {
    if (!stored) return
    try {
      const copy = await window.api.createAgent({
        name: `${stored.name} (cópia)`,
        description: stored.description,
        instructions: stored.instructions,
        model: stored.model,
        allowed_tools: stored.allowed_tools,
        skill_ids: stored.skill_ids,
        team_id: stored.team_id
      })
      message.success(`Cópia criada: ${copy.name}`)
    } catch (error) {
      message.error(`Não consegui duplicar: ${errorMessage(error)}`)
    }
  }

  const exportThis = (): void => {
    if (agent.id === null) return
    const target = { kind: 'agent', id: agent.id } as const
    if (readOnly) void packages.startExport(target)
    else
      void packages.saveThenExport(target, () =>
        sync.settle(async () => editorRef.current?.flushSave())
      )
  }
  const exportItem = exportMenuItem(
    exportThis,
    agent.id === null ? NOT_REGISTERED : sync.conflict ? CHANGED_ELSEWHERE : null
  )

  const actions = isNew ? (
    <Button
      type="primary"
      icon={<Plus {...ICON} />}
      disabled={!name.trim()}
      loading={creating}
      onClick={() => void create()}
    >
      Criar agente
    </Button>
  ) : (
    <>
      {!readOnly && <SaveIndicator state={save.state} />}
      <Dropdown
        trigger={['click']}
        placement="bottomRight"
        menu={{
          items: readOnly
            ? [exportItem]
            : [
                { key: 'dup', icon: <CopyPlus {...ICON} />, label: 'Duplicar' },
                exportItem,
                { type: 'divider' },
                { key: 'del', icon: <Trash2 {...ICON} />, label: 'Excluir…', danger: true }
              ],
          onClick: ({ key }) => {
            if (key === 'dup') void duplicate()
            if (key === 'del' && stored)
              catalogDelete.deleteAgent(stored, usage, () => navigate(catalogTabRoute('agents')))
          }
        }}
      >
        <Button aria-label="Mais ações" icon={<Ellipsis size={16} strokeWidth={1.75} />} />
      </Dropdown>
      <PackageModals packages={packages} />
    </>
  )

  const skillById = new Map(skills.map((s) => [s.id, s]))
  const storedClaude = new Set(
    skills.flatMap((s) => (s.source === 'claude' ? [s.external_name] : []))
  )
  const skillOptions = [
    ...skills
      .filter((s) => !skillIds.includes(s.id))
      .map((s) => ({ value: String(s.id), label: s.name })),
    ...foundSkills
      .filter((item) => !storedClaude.has(item.name))
      .map((item) => ({ value: `${CLAUDE_SKILL}${item.name}`, label: item.name }))
  ]
  const skillRows = catalogRows(
    skillIds.flatMap((id) => skillById.get(id) ?? []),
    []
  )
  const workflows = usage?.workflows ?? []
  const members = usage?.members.filter((m) => !m.support) ?? []
  const supporters = usage?.members.filter((m) => m.support) ?? []

  const inspector = (
    <Flex vertical gap={20}>
      <Section icon={SlidersHorizontal} title="Configuração">
        <Field label="Time">
          <TeamSelect
            value={teamId}
            disabled={readOnly}
            onChange={(next) => {
              setTeamId(next)
              persist({ team_id: next })
            }}
          />
        </Field>
        <Field label="Modelo">
          <AutoComplete
            value={model}
            disabled={readOnly}
            allowClear
            options={MODEL_OPTIONS}
            placeholder="Herdar do workflow"
            aria-label="Modelo"
            onChange={(value?: string) => setModel(value ?? '')}
            onSelect={(value?: string) => commitModel(value ?? '')}
            onClear={() => commitModel('')}
            onBlur={() => commitModel(model)}
            style={{ width: '100%' }}
          />
        </Field>
        <Field label="Ferramentas" align="start">
          <Select
            mode="tags"
            value={tools}
            disabled={readOnly}
            options={TOOL_OPTIONS}
            placeholder={readOnly ? 'As do arquivo' : 'Nenhuma'}
            aria-label="Ferramentas"
            maxTagTextLength={24}
            onChange={(next: string[]) => {
              setTools(next)
              persist({ allowed_tools: next })
            }}
            style={{ width: '100%' }}
          />
        </Field>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          Com permissão restrita, o agente só usa estas ferramentas. mcp__pamis libera as tools da
          Pamis (tasks, notas, cadernos).
        </Typography.Text>
      </Section>
      <Section icon={Puzzle} title="Skills vinculadas" extra={skillIds.length}>
        {skillRows.map((row) => (
          <UsageLink
            key={row.key}
            icon={Puzzle}
            label={row.name}
            href={catalogRoute('skills', row)}
            extra={
              <>
                {row.source === 'claude' && (
                  <Typography.Text type="secondary" style={{ fontSize: 12, flex: 'none' }}>
                    Claude Code
                  </Typography.Text>
                )}
                {!readOnly && (
                  <Tooltip title="Desvincular">
                    <Button
                      size="small"
                      type="text"
                      aria-label={`Desvincular ${row.name}`}
                      icon={<X {...ICON} />}
                      onClick={() => changeSkills(skillIds.filter((id) => id !== row.id))}
                    />
                  </Tooltip>
                )}
              </>
            }
          />
        ))}
        {!skillIds.length && (
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            {readOnly ? 'As skills deste agente ficam no arquivo.' : 'Nenhuma skill vinculada.'}
          </Typography.Text>
        )}
        {!readOnly && (
          <Select<string>
            showSearch={{ optionFilterProp: 'label' }}
            placeholder="Vincular skill…"
            value={null}
            options={skillOptions}
            notFoundContent="Nenhuma skill para vincular"
            onChange={(value) => void linkSkill(value)}
            aria-label="Vincular skill"
            style={{ width: '100%' }}
          />
        )}
      </Section>
      <Section icon={Waypoints} title="Usado em" extra={workflows.length}>
        {workflows.length ? (
          workflows.map((w) => (
            <UsageLink
              key={w.workflow_id}
              icon={Waypoints}
              label={w.workflow_name}
              href={`/workflows/${w.workflow_id}`}
            />
          ))
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            Nenhum workflow usa este agente.
          </Typography.Text>
        )}
      </Section>
      <Section icon={UsersRound} title="Usado pelos membros" extra={members.length}>
        {members.length ? (
          members.map((m) => (
            <UsageLink key={m.member_id} icon={UserRound} label={`${m.role} · ${m.team_name}`} />
          ))
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            Nenhum cargo usa este agente. No organograma de um time, arraste o agente para criar um
            membro.
          </Typography.Text>
        )}
      </Section>
      <Section icon={BotMessageSquare} title="Apoio de" extra={supporters.length}>
        {supporters.length ? (
          supporters.map((m) => (
            <Flex key={m.member_id} vertical gap={2} style={{ minWidth: 0 }}>
              <UsageLink
                icon={UserRound}
                label={`${m.role} · ${m.team_name}`}
                href={`/teams/${m.team_id}?member=${m.member_id}`}
              />
              {m.when_to_use.trim() ? (
                <Typography.Paragraph
                  type="secondary"
                  ellipsis={{ rows: 2, tooltip: m.when_to_use }}
                  style={{
                    margin: 0,
                    paddingInlineStart: 22,
                    fontSize: 12,
                    overflowWrap: 'anywhere'
                  }}
                >
                  {m.when_to_use}
                </Typography.Paragraph>
              ) : (
                <Typography.Text type="warning" style={{ paddingInlineStart: 22, fontSize: 12 }}>
                  <TriangleAlert {...ICON} style={{ verticalAlign: -2 }} /> Sem “quando usar”
                </Typography.Text>
              )}
            </Flex>
          ))
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            Nenhum membro chama este agente como apoio. No painel do membro, use Adicionar agente de
            apoio.
          </Typography.Text>
        )}
      </Section>
      {readOnly && path && <ClaudeFileSection title="Arquivo" path={path} />}
    </Flex>
  )

  return (
    <CatalogLayout
      alert={
        sync.conflict ? (
          <ExternalChangeAlert
            subject="Este agente"
            onReload={() => sync.resolve(false)}
            onKeep={() => void keepMine()}
            style={{ marginBottom: 12 }}
          />
        ) : (
          readOnly && (
            <Alert
              type="info"
              showIcon
              icon={<Lock size={16} strokeWidth={1.75} aria-hidden />}
              style={{ marginBottom: 12 }}
              title="Agente do Claude Code · só leitura"
              description={
                project
                  ? `Vem de ${path ?? 'um arquivo do Claude Code'}, na pasta do projeto ${project}. Para mudar, edite o arquivo; a Pamis relê ao abrir a aba Agentes. O Claude Code só acha este agente quando o passo roda na pasta do projeto.`
                  : `Vem de ${path ?? 'um arquivo do Claude Code'}. Para mudar, edite o arquivo; a Pamis relê ao abrir a aba Agentes. Dá para usar em qualquer workflow.`
              }
            />
          )
        )
      }
      header={
        <CatalogHeader
          kind="agents"
          icon={Bot}
          source={agent.source}
          project={project}
          name={name}
          description={description}
          namePlaceholder="Nome do agente"
          nameLabel="Nome do agente"
          descriptionPlaceholder="Quando usar este agente. O Claude Code lê isto."
          descriptionLabel="Descrição"
          readOnly={readOnly}
          autoFocus={isNew}
          onName={setName}
          onDescription={setDescription}
          onNameCommit={commitName}
          onDescriptionCommit={() => {
            if (description !== sync.base().description) persist({ description })
          }}
          actions={actions}
        />
      }
      workspace={
        <CatalogWorkspace
          title="Instruções"
          hint="Markdown · viram o system prompt do agente"
          readOnly={readOnly}
        >
          {readOnly ? (
            <ClaudeFileBody path={path} label="Instruções" />
          ) : (
            <MarkdownEditor
              editorRef={editorRef}
              label="Instruções"
              markdown={agent.instructions}
              placeholder="Escreva as instruções: o papel do agente, como trabalhar e como responder. Digite / para ver os blocos."
              onChange={() => {
                if (isNew) return
                sync.edited()
                save.markDirty()
              }}
              onSave={async (markdown) => {
                instructions.current = markdown
                if (!isNew) await sync.write({ instructions: markdown }, true)
              }}
            />
          )}
        </CatalogWorkspace>
      }
      inspector={inspector}
    />
  )
}
