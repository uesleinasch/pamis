import { HashRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { TaskListPage } from './pages/TaskListPage'
import { SingleTaskPage } from './pages/SingleTaskPage'
import { ArchivePage } from './pages/ArchivePage'
import { FloatTimerPage } from './pages/FloatTimerPage'
import { DashboardPage } from './pages/DashboardPage'
import { SettingsPage } from './pages/SettingsPage'
import { ProjectsPage } from './pages/ProjectsPage'
import { ProjectDetailPage } from './pages/ProjectDetailPage'
import { LabelsPage } from './pages/LabelsPage'
import { WeeklyReviewPage } from './pages/WeeklyReviewPage'
import { QuickCapturePage } from './pages/QuickCapturePage'
import { TodayPage } from './pages/TodayPage'
import { HorizonsPage } from './pages/HorizonsPage'
import { CalendarPage } from './pages/CalendarPage'
import { NotebooksPage } from './pages/NotebooksPage'
import { GraphPage } from './pages/GraphPage'
import { MemoryPage } from './pages/MemoryPage'
import { WorkflowEditorPage } from './pages/WorkflowEditorPage'
import { WorkflowRunPage } from './pages/WorkflowRunPage'
import { WorkflowsPage } from './pages/WorkflowsPage'
import { TeamsPage } from './pages/TeamsPage'
import { TeamPage } from './pages/TeamPage'
import { AgentPage } from './pages/AgentPage'
import { SkillPage } from './pages/SkillPage'
import { CatalogPage } from './pages/CatalogPage'
import { FeedPage } from './pages/FeedPage'
import { NotFoundPage } from './pages/NotFoundPage'
import { AppShell } from './components/shell/AppShell'

function CatalogRedirect({ kind }: { kind: 'agents' | 'skills' }): React.JSX.Element {
  const { id } = useParams()
  const { search } = useLocation()
  return <Navigate replace to={`/catalog/${kind}/${id}${search}`} />
}

function App(): React.JSX.Element {
  return (
    <HashRouter>
      <Routes>
        <Route path="/float" element={<FloatTimerPage />} />
        <Route path="/quick-capture" element={<QuickCapturePage />} />
        <Route element={<AppShell />}>
          <Route path="/" element={<TaskListPage />} />
          <Route path="/task/:id" element={<SingleTaskPage />} />
          <Route path="/archived" element={<ArchivePage />} />
          <Route path="/feed" element={<FeedPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/project/:id" element={<ProjectDetailPage />} />
          <Route path="/contexts" element={<LabelsPage />} />
          <Route path="/tags" element={<LabelsPage />} />
          <Route path="/review" element={<WeeklyReviewPage />} />
          <Route path="/today" element={<TodayPage />} />
          <Route path="/horizons" element={<HorizonsPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/notebooks" element={<NotebooksPage />} />
          <Route path="/memory" element={<MemoryPage />} />
          <Route path="/graph" element={<GraphPage />} />
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/teams/:id" element={<TeamPage />} />
          <Route path="/workflows" element={<WorkflowsPage />} />
          <Route path="/workflows/agents/:id" element={<CatalogRedirect kind="agents" />} />
          <Route path="/workflows/skills/:id" element={<CatalogRedirect kind="skills" />} />
          <Route path="/workflows/runs/:id" element={<WorkflowRunPage />} />
          <Route path="/workflows/:id" element={<WorkflowEditorPage />} />
          <Route path="/catalog" element={<CatalogPage />} />
          <Route path="/catalog/agents/:id" element={<AgentPage />} />
          <Route path="/catalog/skills/:id" element={<SkillPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}

export default App
