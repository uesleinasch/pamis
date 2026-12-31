import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useSearchParams } from 'react-router-dom'
import { useErrorBoundary } from 'react-error-boundary'
import {
  Alert,
  App,
  Button,
  Col,
  Flex,
  Grid,
  Result,
  Row,
  Spin,
  Tabs,
  type RefSelectProps
} from 'antd'
import { CirclePause, TriangleAlert } from 'lucide-react'
import type { Area, Goal, Project, ProjectMilestone, Task, UpdateProjectInput } from '@shared/types'
import { localDateString } from '@shared/dueState'
import { DeliverProjectModal } from '@renderer/components/projects/DeliverProjectModal'
import { ProjectDeliveryCard } from '@renderer/components/projects/ProjectDeliveryCard'
import { ProjectHeader } from '@renderer/components/projects/ProjectHeader'
import {
  DELIVERY_ANCHOR,
  deliveryBlock,
  headerNotice,
  isDeliveryOpen
} from '@renderer/components/projects/projectDelivery'
import {
  NextActionCard,
  OutcomeCard,
  ProgressCard
} from '@renderer/components/projects/ProjectSummary'
import { ProjectToolsCard } from '@renderer/components/tools/RecommendedToolsCard'
import { ProjectMilestones } from '@renderer/components/projects/ProjectMilestones'
import { ProjectSequence } from '@renderer/components/projects/ProjectSequence'
import { lacksNextAction, openTasks } from '@renderer/components/projects/projectList'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { TaskListView } from '@renderer/components/tasks/TaskListView'
import { useProjectDelivery } from '@renderer/hooks/useProjectDelivery'

interface ProjectData {
  project: Project | null
  areas: Area[]
  goals: Goal[]
  tasks: Task[]
  milestones: ProjectMilestone[]
}

export function ProjectDetailPage(): React.JSX.Element {
  const { id } = useParams<{ id: string }>()
  const projectId = Number(id)
  const { showBoundary } = useErrorBoundary()
  const { message } = App.useApp()
  const screens = Grid.useBreakpoint()
  const [data, setData] = useState<ProjectData | null>(null)
  const [tab, setTab] = useState('tarefas')
  const nextRef = useRef<RefSelectProps>(null)
  const today = localDateString(new Date())
  const [params, setParams] = useSearchParams()
  const focusDelivery = params.get('entrega') === '1'
  const deliveryState = useProjectDelivery(projectId)
  const [delivering, setDelivering] = useState(false)
  const loaded = data !== null

  const focusTimer = useRef<number | undefined>(undefined)

  const showDelivery = useCallback((): void => {
    setTab('resumo')
    window.clearTimeout(focusTimer.current)
    focusTimer.current = window.setTimeout(() => {
      const card = document.getElementById(DELIVERY_ANCHOR)
      card?.scrollIntoView({ block: 'start' })
      card?.focus({ preventScroll: true })
    }, 60)
  }, [])

  useEffect(() => () => window.clearTimeout(focusTimer.current), [])

  useEffect(() => {
    if (!focusDelivery || !loaded) return
    showDelivery()
    setParams(
      (current) => {
        current.delete('entrega')
        return current
      },
      { replace: true }
    )
  }, [focusDelivery, loaded, showDelivery, setParams])

  const load = useCallback((): Promise<void> => {
    return Promise.all([
      window.api.getProject(projectId),
      window.api.listAreas(),
      window.api.listGoals(),
      window.api.listTasks({ projectId, archived: false, status: 'all', sort: 'sequence' }),
      window.api.listMilestones(projectId).catch((error: unknown) => {
        console.error('Falha ao carregar os marcos:', error)
        return [] as ProjectMilestone[]
      })
    ])
      .then(([project, areas, goals, tasks, milestones]) =>
        setData({ project: project ?? null, areas, goals, tasks, milestones })
      )
      .catch(showBoundary)
  }, [projectId, showBoundary])

  useEffect(() => {
    load()
    return window.api.onTasksRefresh(load)
  }, [load])

  const save = useCallback(
    async (patch: UpdateProjectInput, success?: string): Promise<void> => {
      try {
        await window.api.updateProject(projectId, patch)
        if (success) message.success(success)
        await load()
      } catch (error) {
        message.error(errorMessage(error))
      }
    },
    [projectId, load, message]
  )

  if (!data) {
    return (
      <Flex justify="center" style={{ padding: 48 }}>
        <Spin />
      </Flex>
    )
  }
  const { project, areas, goals, tasks, milestones } = data
  if (!project) {
    return (
      <Result status="404" title="Projeto não encontrado" subTitle="Ele pode ter sido excluído." />
    )
  }

  const narrow = screens.md === false
  const deliverBlocked = deliveryBlock(
    project.status,
    isDeliveryOpen(deliveryState.delivery ?? null)
  )
  const deliveryNotice = headerNotice(deliveryState.delivery ?? null, deliveryState.runStatus)
  const deliveryCard = (
    <RegionBoundary region="entrega do projeto" resetKeys={[project.id]}>
      <ProjectDeliveryCard
        project={project}
        state={deliveryState}
        blocked={deliverBlocked}
        onDeliver={() => setDelivering(true)}
      />
    </RegionBoundary>
  )
  const nextCard = <NextActionCard ref={nextRef} project={project} tasks={tasks} onSave={save} />
  const outcomeCard = <OutcomeCard project={project} onSave={save} />
  const progressCard = <ProgressCard project={project} tasks={tasks} today={today} />
  const milestonesCard = (
    <RegionBoundary region="marcos do projeto" resetKeys={[project.id]}>
      <ProjectMilestones
        projectId={project.id}
        milestones={milestones}
        today={today}
        onChanged={load}
      />
    </RegionBoundary>
  )
  const toolsCard = (
    <RegionBoundary region="ferramentas recomendadas" resetKeys={[project.id]}>
      <ProjectToolsCard key={project.id} project={project} onChanged={load} />
    </RegionBoundary>
  )
  const taskArea = (
    <TaskListView
      key={project.id}
      project={{ id: project.id, name: project.name }}
      milestones={milestones}
      sequence={<ProjectSequence project={project} tasks={tasks} />}
      onChanged={load}
    />
  )

  return (
    <div className="h-full overflow-y-auto">
      <PageContainer>
        <ProjectHeader
          project={project}
          areas={areas}
          goals={goals}
          today={today}
          onSave={save}
          onReload={load}
          deliverBlocked={deliverBlocked}
          onDeliver={() => setDelivering(true)}
        />
        {lacksNextAction(project) && (
          <Alert
            type="warning"
            showIcon
            icon={<TriangleAlert size={16} strokeWidth={1.75} aria-hidden />}
            style={{ marginTop: 12 }}
            title="Sem próxima ação definida: o projeto não anda até ter um próximo passo concreto."
            action={
              <Button
                size="small"
                onClick={() => {
                  setTab('resumo')
                  window.setTimeout(() => nextRef.current?.focus(), 0)
                }}
              >
                Definir
              </Button>
            }
          />
        )}
        {narrow && deliveryNotice && (
          <Alert
            type="warning"
            showIcon
            icon={<CirclePause size={16} strokeWidth={1.75} aria-hidden />}
            style={{ marginTop: 12 }}
            title={deliveryNotice}
            action={
              <Button size="small" onClick={showDelivery}>
                Ver
              </Button>
            }
          />
        )}
        <DeliverProjectModal
          project={delivering ? project : null}
          onClose={() => setDelivering(false)}
          onDelivered={() => {
            setDelivering(false)
            deliveryState.reload()
            showDelivery()
          }}
        />
        {narrow ? (
          <Tabs
            activeKey={tab}
            onChange={setTab}
            style={{ marginTop: 8 }}
            items={[
              {
                key: 'tarefas',
                label: (
                  <span>
                    Tarefas{' '}
                    <span
                      style={{
                        fontFamily: 'var(--ant-font-family-code)',
                        fontVariantNumeric: 'tabular-nums'
                      }}
                    >
                      {openTasks(project)}
                    </span>
                  </span>
                ),
                children: taskArea
              },
              {
                key: 'resumo',
                label: 'Resumo',
                children: (
                  <Flex vertical gap={12}>
                    {nextCard}
                    {deliveryCard}
                    {milestonesCard}
                    {outcomeCard}
                    {toolsCard}
                    {progressCard}
                  </Flex>
                )
              }
            ]}
          />
        ) : screens.xl ? (
          <Row gutter={16} wrap={false} style={{ marginTop: 16 }}>
            <Col flex="1 1 0" style={{ minWidth: 0 }}>
              {taskArea}
            </Col>
            <Col flex={screens.xxl ? '0 0 400px' : '0 0 340px'}>
              <Flex vertical gap={12}>
                {nextCard}
                {deliveryCard}
                {milestonesCard}
                {outcomeCard}
                {toolsCard}
                {progressCard}
              </Flex>
            </Col>
          </Row>
        ) : (
          <>
            <Row gutter={[12, 12]} style={{ margin: '16px 0' }}>
              <Col xs={24} md={8}>
                {nextCard}
              </Col>
              <Col xs={24} md={8}>
                {outcomeCard}
              </Col>
              <Col xs={24} md={8}>
                {progressCard}
              </Col>
              <Col xs={24}>{deliveryCard}</Col>
              <Col xs={24}>{milestonesCard}</Col>
              <Col xs={24}>{toolsCard}</Col>
            </Row>
            {taskArea}
          </>
        )}
      </PageContainer>
    </div>
  )
}
