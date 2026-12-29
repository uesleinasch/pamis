import { useRef, useState } from 'react'
import { Alert, App, Button, Dropdown, Flex, Typography } from 'antd'
import { Bot, Ellipsis, Lock, Plus, Puzzle, SlidersHorizontal, Trash2 } from 'lucide-react'
import { TeamSelect } from '@renderer/components/teams/TeamSelect'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { Agent, AgentSkill, ClaudeItem } from '@shared/types'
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
  catalogTabRoute,
  skillUsers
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

const getSkill = (id: number): Promise<AgentSkill> => window.api.getSkill(id)

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

type SkillDraft = Pick<AgentSkill, 'name' | 'description' | 'body' | 'source' | 'team_id'> & {
  id: number | null
}

const NEW_DRAFT: SkillDraft = {
  id: null,
  name: '',
  description: '',
  body: '',
  source: 'local',
  team_id: null
}

const draftFromClaude = (item: ClaudeItem): SkillDraft => ({
  id: null,
  name: item.name,
  description: item.description,
  body: '',
  source: 'claude',
  team_id: null
})

export function SkillPage(): React.JSX.Element {
  const { id: param } = useParams()
  const [params] = useSearchParams()
  const { agents } = useAgents()
  const skills = useSkills()
  const discovery = useClaudeDiscovery()

  const numericId = param && /^\d+$/.test(param) ? Number(param) : null
  const item = useCatalogItem(numericId, getSkill, 'a skill')
  const byId = item.data
  const [revision, setRevision] = useState(0)

  let draft: SkillDraft | undefined
  let external: string | null = null
  if (param === NEW_ITEM) draft = NEW_DRAFT
  else if (param === CLAUDE_ITEM) {
    external = params.get('name') ?? ''
    const found = discovery.found.skills.find((item) => item.name === external)
    draft =
      skills?.find((s) => s.source === 'claude' && s.external_name === external) ??
      (found ? draftFromClaude(found) : undefined)
  } else {
    draft = byId ?? undefined
    if (byId?.source === 'claude') external = byId.external_name
  }
  const claude =
    external === null ? undefined : discovery.found.skills.find((item) => item.name === external)
  useWindowFocus(external === null ? null : () => void discovery.search())

  const loading =
    !agents ||
    !skills ||
    (numericId !== null && byId === undefined) ||
    (param === CLAUDE_ITEM && discovery.searching)

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>
        {draft && agents && skills ? (
          <SkillEditor
            key={
              param === NEW_ITEM
                ? NEW_ITEM
                : `${draft.id ?? `${draft.name}:${draft.description}`}:${revision}`
            }
            skill={draft}
            isNew={param === NEW_ITEM}
            path={claude?.path ?? null}
            project={claude?.project ?? null}
            agents={agents}
            stored={draft.id === null ? undefined : skills.find((s) => s.id === draft.id)}
            onReload={(remote) => {
              if (numericId !== null) item.mutate(remote as AgentSkill)
              setRevision((n) => n + 1)
            }}
            onGone={() => item.mutate(null)}
          />
        ) : (
          <CatalogMissing kind="skills" loading={loading} />
        )}
      </PageContainer>
    </div>
  )
}

interface SkillEditorProps {
  skill: SkillDraft
  isNew: boolean
  path: string | null
  project: string | null
  agents: Agent[]
  stored: AgentSkill | undefined
  onReload: (remote: SkillDraft) => void
  onGone: () => void
}

function SkillEditor({
  skill,
  isNew,
  path,
  project,
  agents,
  stored,
  onReload,
  onGone
}: SkillEditorProps): React.JSX.Element {
  const { message } = App.useApp()
  const navigate = useNavigate()
  const save = useSaveState()
  const catalogDelete = useCatalogDelete()
  const packages = usePackages()
  const readOnly = skill.source === 'claude'
  const [name, setName] = useState(skill.name)
  const [description, setDescription] = useState(skill.description)
  const editorRef = useRef<TaskNotesEditorHandle>(null)
  const body = useRef(skill.body)
  const [teamId, setTeamId] = useState(skill.team_id)
  const [creating, setCreating] = useState(false)
  const sync = useCatalogSync<SkillDraft>({
    initial: skill,
    local: (base) => ({ ...base, name: name.trim(), description, team_id: teamId }),
    get: getSkill,
    update: (id, patch) => window.api.updateSkill(id, patch),
    save,
    reload: onReload,
    gone: onGone
  })

  useLeaveGuard(sync.conflict, 'Esta skill')

  const persist = (
    patch: Partial<Pick<AgentSkill, 'name' | 'description' | 'body' | 'team_id'>>
  ): void => {
    if (isNew || readOnly) return
    void sync.write(patch)
  }

  const keepMine = async (): Promise<void> => {
    sync.resolve(true)
    await editorRef.current?.flushSave()
    persist({ name: name.trim() || sync.base().name, description, team_id: teamId })
  }

  const create = async (): Promise<void> => {
    setCreating(true)
    try {
      await editorRef.current?.flushSave()
      await window.api.createSkill({
        name: name.trim(),
        description,
        body: body.current,
        team_id: teamId
      })
      message.success(`Skill criada: ${name.trim()}`)
      void navigate(catalogTabRoute('skills'))
    } catch (error) {
      message.error(`Não consegui criar a skill: ${errorMessage(error)}`)
    } finally {
      setCreating(false)
    }
  }

  const users = skill.id === null ? [] : skillUsers(skill.id, agents)

  const exportThis = (): void => {
    if (skill.id === null) return
    const target = { kind: 'skill', id: skill.id } as const
    if (readOnly) void packages.startExport(target)
    else
      void packages.saveThenExport(target, () =>
        sync.settle(async () => editorRef.current?.flushSave())
      )
  }
  const exportItem = exportMenuItem(
    exportThis,
    skill.id === null ? NOT_REGISTERED : sync.conflict ? CHANGED_ELSEWHERE : null
  )

  const actions = isNew ? (
    <Button
      type="primary"
      icon={<Plus {...ICON} />}
      disabled={!name.trim()}
      loading={creating}
      onClick={() => void create()}
    >
      Criar skill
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
                exportItem,
                { type: 'divider' },
                { key: 'del', icon: <Trash2 {...ICON} />, label: 'Excluir…', danger: true }
              ],
          onClick: ({ key }) => {
            if (key === 'del' && stored)
              catalogDelete.deleteSkill(stored, agents, () => navigate(catalogTabRoute('skills')))
          }
        }}
      >
        <Button aria-label="Mais ações" icon={<Ellipsis size={16} strokeWidth={1.75} />} />
      </Dropdown>
      <PackageModals packages={packages} />
    </>
  )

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
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          A skill vale para os agentes vinculados e, como etiqueta, só num passo do workflow.
        </Typography.Text>
      </Section>
      <Section icon={Bot} title="Agentes que usam" extra={users.length}>
        {users.length ? (
          users.map((a) => (
            <UsageLink key={a.id} icon={Bot} label={a.name} href={catalogRoute('agents', a)} />
          ))
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            Nenhum agente usa esta skill.
          </Typography.Text>
        )}
      </Section>
      {readOnly && path && <ClaudeFileSection title="Pasta" path={path} />}
    </Flex>
  )

  return (
    <CatalogLayout
      alert={
        sync.conflict ? (
          <ExternalChangeAlert
            subject="Esta skill"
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
              title="Skill do Claude Code · só leitura"
              description={
                project
                  ? `Vem de ${path ?? 'um arquivo do Claude Code'}, na pasta do projeto ${project}. Para mudar, edite a pasta da skill. O Claude Code só acha esta skill quando o passo roda na pasta do projeto.`
                  : `Vem de ${path ?? 'um arquivo do Claude Code'}. Para mudar, edite a pasta da skill. Dá para vincular a agentes e usar em qualquer passo.`
              }
            />
          )
        )
      }
      header={
        <CatalogHeader
          kind="skills"
          icon={Puzzle}
          source={skill.source}
          project={project}
          name={name}
          description={description}
          namePlaceholder="nome-da-skill"
          nameLabel="Nome da skill"
          descriptionPlaceholder="Quando o Claude deve usar esta skill"
          descriptionLabel="Quando usar"
          monoName
          readOnly={readOnly}
          autoFocus={isNew}
          onName={setName}
          onDescription={setDescription}
          onNameCommit={() => {
            const next = name.trim()
            if (isNew) return
            if (!next) setName(sync.base().name)
            else if (next !== sync.base().name) persist({ name: next })
          }}
          onDescriptionCommit={() => {
            if (description !== sync.base().description) persist({ description })
          }}
          actions={actions}
        />
      }
      workspace={
        <CatalogWorkspace
          title="Corpo"
          hint="Markdown · vira o SKILL.md que o Claude Code lê"
          readOnly={readOnly}
        >
          {readOnly ? (
            <ClaudeFileBody path={path} label="Corpo" />
          ) : (
            <MarkdownEditor
              editorRef={editorRef}
              label="Corpo"
              markdown={skill.body}
              placeholder="Escreva o passo a passo da skill: o que fazer, em que ordem e o que conferir. Digite / para ver os blocos."
              onChange={() => {
                if (isNew) return
                sync.edited()
                save.markDirty()
              }}
              onSave={async (markdown) => {
                body.current = markdown
                if (!isNew) await sync.write({ body: markdown }, true)
              }}
            />
          )}
        </CatalogWorkspace>
      }
      inspector={inspector}
    />
  )
}
