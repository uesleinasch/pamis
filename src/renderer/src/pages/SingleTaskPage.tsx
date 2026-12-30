import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useParams } from 'react-router-dom'
import { App, Button, Card, ConfigProvider, Drawer, Empty, Flex, Grid, Spin } from 'antd'
import { SameRepoBanner } from '@renderer/components/tasks/SameRepoBanner'
import { ArchivedTaskBanner } from '@renderer/components/tasks/ArchivedTaskBanner'
import { ArrowLeft } from 'lucide-react'
import type { TaskStatus, UpdateTaskInput, Workflow } from '@shared/types'
import { useTaskDetail } from '@renderer/hooks/useTaskDetail'
import { useParentTask } from '@renderer/hooks/useParentTask'
import { useTimerStore } from '@renderer/stores/timerStore'
import { useNotification } from '@renderer/hooks/useNotification'
import { usePersistedState } from '@renderer/hooks/usePersistedState'
import { PageContainer } from '@renderer/components/shell/PageContainer'
import { JiraFieldsSheet } from '@renderer/components/jira/JiraFieldsSheet'
import type { TaskNotesEditorHandle } from '@renderer/components/editor/TaskNotesEditor'
import type { TaskDrawingEditorHandle } from '@renderer/components/editor/TaskDrawingEditor'
import type { NotesTab } from '@renderer/components/editor/NotesPanel'
import { parseNotes } from '@renderer/components/editor/notesFormat'
import { NotesActions } from '@renderer/components/editor/NotesActions'
import { TaskHeader, type InspectorPlacement } from '@renderer/components/tasks/TaskHeader'
import { TaskHistoryPanel } from '@renderer/components/tasks/TaskHistoryPanel'
import { TaskWorkspace } from '@renderer/components/tasks/TaskWorkspace'
import { MovableSlot } from '@renderer/components/tasks/MovableSlot'
import { useMovableHost } from '@renderer/hooks/useMovableHost'
import { TaskGitPanel } from '@renderer/components/git/TaskGitPanel'
import { TaskFilesPanel } from '@renderer/components/files/TaskFilesPanel'
import { changedCount } from '@renderer/components/git/gitView'
import { useGitStatus } from '@renderer/hooks/useGitStatus'
import { effectiveWorkingDir } from '@shared/workingDir'
import {
  TaskDetailTabs,
  TaskInspector,
  type DetailTab,
  type InspectorTab
} from '@renderer/components/tasks/TaskInspector'
import { TaskTimePanel } from '@renderer/components/tasks/TaskTimePanel'
import { TaskDetailsPanel } from '@renderer/components/tasks/TaskDetailsPanel'
import { TaskRelationsPanel } from '@renderer/components/tasks/TaskRelationsPanel'
import { useWorkflowPrefs } from '@renderer/lib/workflowPrefs'
import { useWorkflowList } from '@renderer/hooks/useWorkflows'
import { RegionBoundary } from '@renderer/components/shell/RegionBoundary'
import { TaskToolsCard } from '@renderer/components/tools/RecommendedToolsCard'
import { TaskTeamSection } from '@renderer/components/tasks/TaskTeamSection'
import { TASK_TEAM_ANCHOR } from '@renderer/components/teams/teamWork'
import { taskWorkflows } from '@renderer/components/workflow/workflowCentral'
import {
  TaskRunWorkflowButton,
  TaskRunWorkflowModal,
  TaskWorkflowSection
} from '@renderer/components/tasks/TaskWorkflow'
import { TaskTeamChip } from '@renderer/components/teams/TaskTeamChip'
import { useTaskTeam } from '@renderer/components/teams/useTaskTeam'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

async function syncNotesOnLeave(taskId: number): Promise<void> {
  try {
    const config = await window.api.notionGetConfig()
    if (config?.apiKey && config.databaseId) await window.api.syncTaskNotes(taskId)
  } catch (e) {
    console.error('Sync das notas ao sair falhou:', e)
  }
}

export function SingleTaskPage(): React.JSX.Element {
  const navigate = useNavigate()
  const { message } = App.useApp()
  const { id } = useParams<{ id: string }>()
  const taskId = parseInt(id || '0', 10)
  const screens = Grid.useBreakpoint()
  const narrow = screens.md === false
  const placement: InspectorPlacement = narrow ? 'tabs' : screens.xl ? 'side' : 'drawer'

  const {
    task,
    timeEntries,
    loading,
    refreshTask,
    updateTask,
    updateStatus,
    archiveTask,
    unarchiveTask,
    deleteTask
  } = useTaskDetail(taskId)
  const parent = useParentTask(task?.id === taskId ? task.parent_task_id : null)
  const git = useGitStatus(taskId)

  const { timers, startTimer, stopTimer, resetTimer, syncWithDatabase } = useTimerStore()
  const { notify } = useNotification()

  const isRunning = !!timers[taskId]
  const displaySeconds = isRunning ? timers[taskId].displaySeconds : task?.total_seconds || 0
  const timeLimit = task?.time_limit_seconds
  const overLimit = !!timeLimit && displaySeconds >= timeLimit
  const notifiedRef = useRef(false)

  const [inspectorOpen, setInspectorOpen] = usePersistedState('ticktask:taskInspectorOpen', true)
  const [inspectorDrawer, setInspectorDrawer] = useState(false)
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('tempo')
  const [closedRepoNotice, setClosedRepoNotice] = useState<number | null>(null)
  const [narrowTab, setNarrowTab] = useState<DetailTab>('notas')
  const [focus, setFocus] = useState(false)
  const workspaceHost = useMovableHost()
  const [jiraFieldsOpen, setJiraFieldsOpen] = useState(false)
  const [runTarget, setRunTarget] = useState<Workflow | null>(null)
  const workflows = useWorkflowList()
  const taskTeamLoad = useTaskTeam(taskId, task?.id === taskId ? (task.team_id ?? null) : null)
  const taskTeam = taskTeamLoad.data ?? null

  const [syncingNotes, setSyncingNotes] = useState(false)
  const notesEditorRef = useRef<TaskNotesEditorHandle>(null)
  const drawingEditorRef = useRef<TaskDrawingEditorHandle>(null)
  const notesDirtyRef = useRef(false)
  const notesSyncingRef = useRef(false)
  const { notesSyncInterval, showFilesTab } = useWorkflowPrefs()
  const [localExportPath, setLocalExportPath] = useState<string | null>(null)
  const [exportingLocal, setExportingLocal] = useState(false)
  const localExportRef = useRef<string | null>(null)
  localExportRef.current = localExportPath

  // O editor grava direto pelo IPC, sem passar pelo useTaskDetail: `task.notes` envelhece enquanto
  // a página vive, e uma remontagem do editor voltaria ao conteúdo da entrada.
  const [savedNotes, setSavedNotes] = useState<string | null>(null)
  const [savedDrawing, setSavedDrawing] = useState<string | null>(null)
  const [notesTab, setNotesTab] = useState<NotesTab>('notes')

  useEffect(() => {
    setSavedNotes(null)
    setSavedDrawing(null)
    setNotesTab('notes')
    setFocus(false)
    notifiedRef.current = false
  }, [taskId])

  useEffect(() => {
    if (placement === 'side') setInspectorDrawer(false)
  }, [placement])

  useEffect(() => setSavedNotes(null), [task?.notes])
  useEffect(() => setSavedDrawing(null), [task?.drawing])

  const initialNotes = useMemo(
    () => parseNotes(savedNotes ?? task?.notes),
    [savedNotes, task?.notes]
  )

  useEffect(() => {
    setLocalExportPath(task?.local_export_path ?? null)
  }, [task?.local_export_path])

  useEffect(() => {
    if (task?.is_running) syncWithDatabase()
  }, [task?.is_running, syncWithDatabase])

  useEffect(() => {
    if (timeLimit && displaySeconds >= timeLimit && !notifiedRef.current) {
      notifiedRef.current = true
      notify('Tempo Limite!', `A tarefa "${task?.name}" atingiu o limite de tempo`, task?.id)
    }
  }, [displaySeconds, timeLimit, task?.name, task?.id, notify])

  const run = useCallback(
    async (action: () => Promise<unknown>, success?: string): Promise<void> => {
      try {
        await action()
        if (success) message.success(success)
      } catch (error) {
        message.error(error instanceof Error ? errorMessage(error) : 'Não foi possível concluir')
      }
    },
    [message]
  )

  const update = useCallback(
    (data: UpdateTaskInput, options?: { confirmDir?: boolean }): Promise<void> =>
      run(() => updateTask(data, options)),
    [run, updateTask]
  )

  const handleStart = useCallback(() => run(() => startTimer(taskId)), [run, startTimer, taskId])

  const handlePause = useCallback(
    () =>
      run(async () => {
        await stopTimer(taskId)
        await refreshTask()
      }),
    [run, stopTimer, taskId, refreshTask]
  )

  const handleFinish = useCallback(
    () =>
      run(async () => {
        if (useTimerStore.getState().timers[taskId]) await stopTimer(taskId)
        await updateStatus('finalizada')
      }, 'Tarefa finalizada'),
    [run, stopTimer, taskId, updateStatus]
  )

  const handleResetTime = useCallback(
    () =>
      run(async () => {
        await resetTimer(taskId)
        notifiedRef.current = false
        await refreshTask()
      }, 'Tempo zerado'),
    [run, resetTimer, taskId, refreshTask]
  )

  const handleStatusChange = useCallback(
    (status: TaskStatus) => run(() => updateStatus(status), 'Status alterado'),
    [run, updateStatus]
  )

  const handleArchive = useCallback(
    () =>
      run(async () => {
        await archiveTask()
        await refreshTask()
      }, 'Tarefa arquivada'),
    [run, archiveTask, refreshTask]
  )

  const handleUnarchive = useCallback(
    () => run(unarchiveTask, 'Tarefa desarquivada'),
    [run, unarchiveTask]
  )

  const handleDelete = useCallback(
    () =>
      run(async () => {
        await deleteTask()
        navigate('/')
      }, 'Tarefa excluída'),
    [run, deleteTask, navigate]
  )

  const afterTimeChange = useCallback(async (): Promise<void> => {
    await refreshTask()
    if (useTimerStore.getState().timers[taskId]) syncWithDatabase()
  }, [refreshTask, taskId, syncWithDatabase])

  const handleAddTime = useCallback(
    async (seconds: number): Promise<void> => {
      await window.api.addManualTime(taskId, seconds)
      await afterTimeChange()
    },
    [taskId, afterTimeChange]
  )

  const handleSetTotal = useCallback(
    async (seconds: number): Promise<void> => {
      await window.api.setTotalTime(taskId, seconds)
      await afterTimeChange()
    },
    [taskId, afterTimeChange]
  )

  const handleNotesChange = useCallback((): void => {
    notesDirtyRef.current = true
  }, [])

  const handleSaveAndSync = useCallback(async (): Promise<void> => {
    if (notesSyncingRef.current) return
    notesSyncingRef.current = true
    setSyncingNotes(true)
    try {
      await notesEditorRef.current?.flushSave()
      await window.api.syncTaskNotes(taskId)
      notesDirtyRef.current = false
      message.success('Notas sincronizadas com o Notion')
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Erro ao sincronizar')
    } finally {
      notesSyncingRef.current = false
      setSyncingNotes(false)
    }
  }, [taskId, message])

  const flushNotes = useCallback(async (): Promise<void> => {
    await notesEditorRef.current?.flushSave()
  }, [])

  const handleExportLocalChoose = useCallback(async (): Promise<void> => {
    if (exportingLocal) return
    setExportingLocal(true)
    try {
      await notesEditorRef.current?.flushSave()
      const filePath = await window.api.exportNotesLocalChoose(taskId)
      if (filePath) {
        setLocalExportPath(filePath)
        message.success('Nota salva localmente')
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : 'Erro ao salvar localmente')
    } finally {
      setExportingLocal(false)
    }
  }, [taskId, exportingLocal, message])

  const reexportLocal = useCallback((): void => {
    if (!localExportRef.current) return
    window.api.exportNotesLocal(taskId).catch((e) => console.error('Export local falhou:', e))
  }, [taskId])

  const handleNotesSaved = useCallback(
    (notes: string): void => {
      setSavedNotes(notes)
      reexportLocal()
    },
    [reexportLocal]
  )

  const handleDrawingSaved = useCallback(
    (drawing: string): void => {
      setSavedDrawing(drawing)
      reexportLocal()
    },
    [reexportLocal]
  )

  useEffect(() => {
    const interval = setInterval(async () => {
      if (!notesDirtyRef.current || notesSyncingRef.current) return
      const config = await window.api.notionGetConfig()
      if (!config?.apiKey || !config?.databaseId) return
      notesSyncingRef.current = true
      try {
        await notesEditorRef.current?.flushSave()
        await window.api.syncTaskNotes(taskId)
        notesDirtyRef.current = false
      } catch (e) {
        console.error('Auto-sync de notas falhou:', e)
      } finally {
        notesSyncingRef.current = false
      }
    }, notesSyncInterval * 1000)
    return () => {
      clearInterval(interval)
      if (!notesDirtyRef.current) return
      notesDirtyRef.current = false
      void syncNotesOnLeave(taskId)
    }
  }, [taskId, notesSyncInterval])

  const showRelations = useCallback((): void => {
    setInspectorTab('relacoes')
    setNarrowTab('relacoes')
    if (placement === 'side') setInspectorOpen(true)
    else if (placement === 'drawer') setInspectorDrawer(true)
  }, [placement, setInspectorOpen])

  const showTeam = useCallback((): void => {
    setInspectorTab('detalhes')
    setNarrowTab('detalhes')
    if (placement === 'side') setInspectorOpen(true)
    else if (placement === 'drawer') setInspectorDrawer(true)
    window.setTimeout(() => {
      const el = document.getElementById(TASK_TEAM_ANCHOR)
      if (!el) return
      el.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      el.classList.remove('ct-flash')
      void el.offsetWidth
      el.classList.add('ct-flash')
      window.setTimeout(() => el.classList.remove('ct-flash'), 1400)
    }, 260)
  }, [placement, setInspectorOpen])

  const toggleInspector = useCallback((): void => {
    if (placement === 'side') setInspectorOpen(!inspectorOpen)
    else setInspectorDrawer(true)
  }, [placement, inspectorOpen, setInspectorOpen])

  if (!task || task.id !== taskId) {
    return loading ? (
      <Flex align="center" justify="center" className="h-full">
        <Spin />
      </Flex>
    ) : (
      <Flex vertical align="center" justify="center" gap={16} className="h-full">
        <Empty description="Tarefa não encontrada" />
        <Button icon={<ArrowLeft size={16} strokeWidth={1.75} />} onClick={() => navigate('/')}>
          Voltar para Tarefas
        </Button>
      </Flex>
    )
  }

  const startBlocked = !!task.is_blocked && !isRunning
  const readOnly = !!task.is_archived
  const runnable = taskWorkflows(workflows, task.workflow_id)
  const lock = (node: React.JSX.Element): React.JSX.Element =>
    readOnly ? <ConfigProvider componentDisabled>{node}</ConfigProvider> : node
  const banner = readOnly ? (
    <ArchivedTaskBanner archivedAt={task.archived_at} onUnarchive={() => void handleUnarchive()} />
  ) : (
    <SameRepoBanner
      key={task.id}
      task={task}
      narrow={narrow}
      closed={closedRepoNotice === task.id}
      onClose={() => setClosedRepoNotice(task.id)}
      update={updateTask}
    />
  )

  const header = (
    <TaskHeader
      task={task}
      parent={typeof parent === 'object' ? parent : null}
      displaySeconds={displaySeconds}
      isRunning={isRunning}
      overLimit={overLimit}
      compact={narrow}
      showTimerLabel={!!screens.lg}
      inspector={placement}
      inspectorOpen={inspectorOpen}
      onToggleInspector={toggleInspector}
      onRename={(name) => update({ name })}
      onDescribe={(description) => update({ description })}
      onStatusChange={handleStatusChange}
      onStart={handleStart}
      onPause={handlePause}
      onFinish={handleFinish}
      onResetTime={handleResetTime}
      onArchive={handleArchive}
      onUnarchive={handleUnarchive}
      onDelete={handleDelete}
      onOpenJiraFields={() => setJiraFieldsOpen(true)}
      onWorkingDirChange={refreshTask}
      onUpdate={update}
      onShowRelations={showRelations}
      teamChip={
        <TaskTeamChip
          team={
            task.team_id == null
              ? null
              : taskTeam
                ? { name: taskTeam.state.team_name, color: taskTeam.state.team_color }
                : { name: '…', color: null }
          }
          state={taskTeam?.intake?.state ?? 'marcada'}
          maxName={220}
          detail={
            task.team_id == null
              ? 'Entregar a um time: os workflows de entrada dele rodam com esta tarefa'
              : 'Clique para ver o bloco Time'
          }
          onClick={showTeam}
        />
      }
      runWorkflow={
        <TaskRunWorkflowButton
          task={task}
          workflows={runnable}
          showLabel={!!screens.lg}
          disabled={readOnly}
          onRun={setRunTarget}
        />
      }
    />
  )

  const workspace = createPortal(
    <TaskWorkspace
      owner={{ kind: 'task', id: task.id }}
      title={task.name}
      fill={!narrow}
      showLabels={!!screens.sm}
      tab={notesTab}
      onTabChange={setNotesTab}
      focus={focus}
      onFocusChange={setFocus}
      notesActions={
        <NotesActions
          taskId={task.id}
          beforeDriveSend={flushNotes}
          localExportPath={localExportPath}
          exportingLocal={exportingLocal}
          onExportLocal={handleExportLocalChoose}
          syncingNotes={syncingNotes}
          onSaveAndSync={handleSaveAndSync}
          showFile={!!screens.lg}
        />
      }
      history={
        <TaskHistoryPanel
          taskId={task.id}
          hasSubtasks={(task.subtask_count ?? 0) > 0}
          readOnly={task.is_archived}
        />
      }
      files={
        showFilesTab
          ? (active) => (
              <TaskFilesPanel
                key={task.id}
                taskId={task.id}
                dir={effectiveWorkingDir(task).dir}
                active={active}
                onWorkingDirChange={refreshTask}
                onWritten={git.reload}
              />
            )
          : undefined
      }
      git={{
        count: changedCount(git.data),
        render: (active) => (
          <TaskGitPanel
            key={task.id}
            taskId={task.id}
            dir={effectiveWorkingDir(task).dir}
            active={active}
            git={git}
            onWorkingDirChange={refreshTask}
          />
        )
      }}
      timer={{
        displaySeconds,
        isRunning,
        startBlocked,
        onToggle: () => void (isRunning ? handlePause() : handleStart())
      }}
      initialContent={initialNotes}
      editorRef={notesEditorRef}
      onChange={handleNotesChange}
      onSaved={handleNotesSaved}
      initialDrawing={savedDrawing ?? task.drawing ?? null}
      drawingRef={drawingEditorRef}
      onDrawingChange={handleNotesChange}
      onDrawingSaved={handleDrawingSaved}
      readOnly={readOnly}
    />,
    workspaceHost
  )

  const panels = {
    tempo: lock(
      <TaskTimePanel
        task={task}
        displaySeconds={displaySeconds}
        timeEntries={timeEntries}
        onAddTime={handleAddTime}
        onSetTotal={handleSetTotal}
        onSetLimit={(seconds) => update({ time_limit_seconds: seconds })}
        onUpdateEntry={async (id, startIso, endIso) => {
          await window.api.updateTimeEntry(id, startIso, endIso)
          await afterTimeChange()
        }}
        onDeleteEntry={async (id) => {
          await window.api.deleteTimeEntry(id)
          await afterTimeChange()
        }}
      />
    ),
    detalhes: lock(
      <TaskDetailsPanel
        task={task}
        refreshTask={refreshTask}
        onOpenJiraFields={() => setJiraFieldsOpen(true)}
        teamSection={
          <TaskTeamSection
            task={task}
            team={taskTeam}
            error={taskTeamLoad.error}
            onRetry={taskTeamLoad.reload}
            refreshTask={refreshTask}
          />
        }
        workflowSection={
          <RegionBoundary region="bloco Workflow" resetKeys={[task.id]}>
            <TaskWorkflowSection
              task={task}
              workflows={runnable}
              refreshTask={refreshTask}
              onRun={setRunTarget}
            />
          </RegionBoundary>
        }
        toolsSection={
          <RegionBoundary region="ferramentas recomendadas" resetKeys={[task.id]}>
            <TaskToolsCard
              key={task.id}
              task={task}
              projectId={
                task.project_id ?? (typeof parent === 'object' ? parent?.project_id : null) ?? null
              }
              refreshTask={refreshTask}
            />
          </RegionBoundary>
        }
      />
    ),
    relacoes: lock(<TaskRelationsPanel task={task} parent={parent} refreshTask={refreshTask} />)
  }

  const inspector = (
    <TaskInspector
      task={task}
      activeKey={inspectorTab}
      onChange={setInspectorTab}
      panels={panels}
    />
  )

  const overlays = (
    <>
      {task.jira_key && (
        <JiraFieldsSheet taskId={task.id} open={jiraFieldsOpen} onOpenChange={setJiraFieldsOpen} />
      )}
      {runTarget && (
        <RegionBoundary region="rodar workflow" resetKeys={[runTarget.id]}>
          <TaskRunWorkflowModal
            workflow={runTarget}
            taskId={task.id}
            onClose={() => setRunTarget(null)}
          />
        </RegionBoundary>
      )}
    </>
  )

  // Cada arranjo só diz onde a área de trabalho fica: montar outra perderia a aba e os rascunhos.
  const page = (layout: React.JSX.Element): React.JSX.Element => (
    <>
      {layout}
      {workspace}
    </>
  )

  if (placement === 'tabs') {
    return page(
      <div className="h-full" style={{ overflowY: 'auto' }}>
        <PageContainer>
          {banner}
          {header}
          <TaskDetailTabs
            task={task}
            activeKey={narrowTab}
            onChange={setNarrowTab}
            notes={<MovableSlot host={workspaceHost} />}
            panels={panels}
          />
        </PageContainer>
        {overlays}
      </div>
    )
  }

  return page(
    <div className="h-full" style={{ overflowY: 'auto' }}>
      <PageContainer
        style={{ minHeight: '100%', display: 'flex', flexDirection: 'column', gap: 16 }}
      >
        <div>
          {banner}
          {header}
        </div>
        <Flex gap={16} style={{ flex: 1, minHeight: 520 }}>
          <div style={{ flex: '1 1 0', minWidth: 0 }}>
            <MovableSlot host={workspaceHost} />
          </div>
          {placement === 'side' && inspectorOpen && (
            <Card
              size="small"
              style={{
                flex: `0 0 ${screens.xxl ? 420 : 380}px`,
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column'
              }}
              styles={{ body: { paddingTop: 4, flex: 1, minHeight: 0, overflowY: 'auto' } }}
            >
              {inspector}
            </Card>
          )}
        </Flex>
      </PageContainer>
      {placement === 'drawer' && (
        <Drawer
          open={inspectorDrawer}
          onClose={() => setInspectorDrawer(false)}
          size={400}
          title={task.name}
          styles={{ body: { paddingTop: 0 } }}
        >
          {inspector}
        </Drawer>
      )}
      {overlays}
    </div>
  )
}
