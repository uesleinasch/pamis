import type { WeeklyReview } from '@shared/types'
import { calendarDaysSince, isReviewOverdue } from '@shared/healthLimits'

export type NavKey =
  | 'tasks'
  | 'today'
  | 'calendar'
  | 'review'
  | 'projects'
  | 'horizons'
  | 'labels'
  | 'notebooks'
  | 'memory'
  | 'graph'
  | 'dashboard'
  | 'teams'
  | 'workflows'
  | 'catalog'
  | 'feed'
  | 'archived'
  | 'settings'

export interface NavRoute {
  key: NavKey
  label: string
  route: string
}

export interface NavGroup {
  label: string
  items: NavRoute[]
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Fluxo',
    items: [
      { key: 'tasks', label: 'Tarefas', route: '/' },
      { key: 'today', label: 'Hoje', route: '/today' },
      { key: 'calendar', label: 'Calendário', route: '/calendar' },
      { key: 'review', label: 'Revisão semanal', route: '/review' }
    ]
  },
  {
    label: 'Organizar',
    items: [
      { key: 'projects', label: 'Projetos', route: '/projects' },
      { key: 'horizons', label: 'Horizontes', route: '/horizons' },
      { key: 'labels', label: 'Contextos e tags', route: '/contexts' }
    ]
  },
  {
    label: 'Conhecimento',
    items: [
      { key: 'notebooks', label: 'Cadernos', route: '/notebooks' },
      { key: 'memory', label: 'Memória', route: '/memory' },
      { key: 'graph', label: 'Grafo', route: '/graph' },
      { key: 'dashboard', label: 'Dashboard', route: '/dashboard' }
    ]
  },
  {
    label: 'Automação',
    items: [
      { key: 'teams', label: 'Times', route: '/teams' },
      { key: 'workflows', label: 'Workflows', route: '/workflows' },
      { key: 'catalog', label: 'Agentes e Skills', route: '/catalog' }
    ]
  }
]

export const NAV_FOOTER: NavRoute[] = [
  { key: 'feed', label: 'Feed', route: '/feed' },
  { key: 'archived', label: 'Arquivo', route: '/archived' },
  { key: 'settings', label: 'Configurações', route: '/settings' }
]

const ALL_ROUTES = [...NAV_GROUPS.flatMap((group) => group.items), ...NAV_FOOTER]

export function navKeyFor(pathname: string): NavKey | null {
  if (pathname === '/' || pathname.startsWith('/task/')) return 'tasks'
  if (pathname.startsWith('/project/')) return 'projects'
  if (pathname === '/tags') return 'labels'
  if (pathname.startsWith('/workflows')) return 'workflows'
  if (pathname.startsWith('/catalog')) return 'catalog'
  if (pathname.startsWith('/teams')) return 'teams'
  return ALL_ROUTES.find((item) => item.route === pathname)?.key ?? null
}

export function screenTitle(pathname: string): string {
  if (pathname.startsWith('/task/')) return 'Tarefa'
  if (pathname.startsWith('/project/')) return 'Projeto'
  if (pathname.startsWith('/catalog/agents/')) return 'Agente'
  if (pathname.startsWith('/catalog/skills/')) return 'Skill'
  if (/^\/workflows\/\d+/.test(pathname)) return 'Workflow'
  if (/^\/teams\/\d+/.test(pathname)) return 'Time'
  const key = navKeyFor(pathname)
  return ALL_ROUTES.find((item) => item.key === key)?.label ?? 'Pamis'
}

export function isWeeklyReviewOverdue(reviews: readonly WeeklyReview[], now: Date): boolean {
  const days = reviews
    .filter((review) => review.completed_at)
    .map((review) => calendarDaysSince(review.completed_at as string, now))
  return isReviewOverdue(days.length ? Math.min(...days) : null)
}
