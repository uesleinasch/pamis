import type { FeedItem, FeedOrigin, FeedState } from '@shared/types'
import { FEED_STATES } from '@shared/feed'

export const FEED_ORIGIN_LABEL: Record<FeedOrigin, string> = {
  workflow: 'Workflow',
  time: 'Time',
  prazo: 'Prazo',
  integracao: 'Integrações',
  mcp: 'MCP',
  sistema: 'Sistema'
}

const ANSWER_LABEL: Record<string, string> = {
  sim: 'Confirmado',
  nao: 'Negado',
  permitir: 'Permitido',
  sempre: 'Permitido',
  negar: 'Negado'
}

export const isFeedPending = (item: FeedItem): boolean => item.ask_state === 'aguardando'

export function feedDate(sqlite: string): Date {
  return new Date(`${sqlite.replace(' ', 'T')}Z`)
}

const pad = (n: number): string => String(n).padStart(2, '0')
const clock = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`
const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

export const feedTime = (item: FeedItem): string => clock(feedDate(item.created_at))

export function feedAnsweredAt(item: FeedItem, now: Date): string {
  if (!item.answered_at) return ''
  const d = feedDate(item.answered_at)
  return dayKey(d) === dayKey(now)
    ? clock(d)
    : `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${clock(d)}`
}

export function feedMoment(sqlite: string, now: Date): { day: string; time: string } {
  const d = feedDate(sqlite)
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1)
  const day =
    dayKey(d) === dayKey(now)
      ? 'hoje'
      : dayKey(d) === dayKey(yesterday)
        ? 'ontem'
        : `${pad(d.getDate())}/${pad(d.getMonth() + 1)}`
  return { day, time: clock(d) }
}

export function feedOriginText(item: FeedItem): string {
  return [
    FEED_ORIGIN_LABEL[item.origin],
    item.sub_origin,
    item.kind === 'permissao' ? 'permissão' : null
  ]
    .filter(Boolean)
    .join(' · ')
}

export function feedContext(item: FeedItem): string {
  const member = item.member_role
    ? [item.member_role, item.team_name].filter(Boolean).join(' · ')
    : item.team_name
      ? `Time ${item.team_name}`
      : null
  return [
    item.workflow_name,
    item.run_id ? `Execução #${item.run_id}` : null,
    item.step_label ? `Passo ${item.step_label}` : null,
    member,
    item.task_id ? `Tarefa #${item.task_id}` : null
  ]
    .filter(Boolean)
    .join(' · ')
}

export function feedRoute(item: FeedItem): string | null {
  if (item.route) return item.route
  if (item.run_id) return `/workflows/runs/${item.run_id}`
  if (item.task_id) return `/task/${item.task_id}`
  if (item.team_id) return `/teams/${item.team_id}`
  if (item.workflow_id) return `/workflows/${item.workflow_id}`
  return null
}

export type FeedTargetKind = 'run' | 'task' | 'team' | 'workflow' | 'settings' | 'other'

export function feedTarget(
  item: FeedItem
): { route: string; kind: FeedTargetKind; label: string } | null {
  const route = feedRoute(item)
  if (!route) return null
  const run = /^\/workflows\/runs\/(\d+)/.exec(route)
  if (run) return { route, kind: 'run', label: `Abrir execução #${run[1]}` }
  const task = /^\/task\/(\d+)/.exec(route)
  if (task) return { route, kind: 'task', label: `Abrir tarefa #${task[1]}` }
  if (route.startsWith('/teams/')) return { route, kind: 'team', label: 'Abrir time' }
  if (/^\/workflows\/\d+/.test(route)) return { route, kind: 'workflow', label: 'Abrir workflow' }
  if (route.startsWith('/settings'))
    return { route, kind: 'settings', label: 'Abrir Configurações' }
  return { route, kind: 'other', label: 'Abrir' }
}

export function feedStateParam(value: string | null): FeedState | null {
  return FEED_STATES.find((state) => state === value) ?? null
}

export function feedAnswerText(item: FeedItem): string {
  const answer = item.answer ?? ''
  return item.kind === 'texto' ? answer : (ANSWER_LABEL[answer] ?? answer)
}

export function feedDayLabel(date: Date, now: Date): string {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const diff = Math.round((today.getTime() - day.getTime()) / 86_400_000)
  if (diff === 0) return 'Hoje'
  if (diff === 1) return 'Ontem'
  const label = date.toLocaleDateString('pt-BR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    ...(date.getFullYear() === now.getFullYear() ? null : { year: 'numeric' })
  })
  return label.charAt(0).toUpperCase() + label.slice(1)
}

export interface FeedGroup {
  key: string
  label: string
  pending: boolean
  items: FeedItem[]
}

export function feedGroups(items: FeedItem[], pinPending: boolean, now: Date): FeedGroup[] {
  const pending = pinPending ? items.filter(isFeedPending) : []
  const groups: FeedGroup[] = pending.length
    ? [{ key: 'pending', label: 'Precisam de você', pending: true, items: pending }]
    : []
  const byDay = new Map<string, FeedGroup>()
  const rest = [...items]
    .filter((item) => !pending.includes(item))
    .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
  for (const item of rest) {
    const date = feedDate(item.created_at)
    const key = dayKey(date)
    let group = byDay.get(key)
    if (!group) {
      group = { key, label: feedDayLabel(date, now), pending: false, items: [] }
      byDay.set(key, group)
      groups.push(group)
    }
    group.items.push(item)
  }
  return groups
}

export const FEED_DELETE_BLOCKED_TIP = 'Responda ou cancele a execução antes de apagar'

export const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`
const keptQuestions = (kept: number): string =>
  plural(kept, 'pergunta esperando resposta', 'perguntas esperando resposta')

export function feedDeleteConfirm(
  asked: number,
  deletable: number
): { title: string; content: string } {
  const kept = asked - deletable
  return {
    title:
      asked === 1
        ? 'Apagar este item do Feed?'
        : `Apagar ${plural(deletable, 'item', 'itens')} do Feed?`,
    content:
      (deletable === 1 ? 'O item some do Feed de vez.' : 'Os itens somem do Feed de vez.') +
      ' Não dá para desfazer.' +
      (kept
        ? ` ${keptQuestions(kept)} ${kept === 1 ? 'fica' : 'ficam'} no Feed: responda ou cancele a execução.`
        : '')
  }
}

export function feedDeleteResult(
  asked: number,
  deleted: number
): { type: 'success' | 'warning'; text: string } {
  const kept = asked - deleted
  const done = plural(deleted, 'item apagado', 'itens apagados')
  if (!kept) return { type: 'success', text: deleted === 1 ? 'Item apagado.' : `${done}.` }
  return {
    type: 'warning',
    text: `${done}. ${keptQuestions(kept)} ${kept === 1 ? 'ficou' : 'ficaram'}: responda ou cancele a execução.`
  }
}
