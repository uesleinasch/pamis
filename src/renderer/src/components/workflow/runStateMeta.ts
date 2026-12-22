import {
  Ban,
  Cable,
  CalendarClock,
  CircleCheck,
  CircleDashed,
  CirclePause,
  CirclePlay,
  CircleSlash,
  CircleX,
  Clock,
  Forward,
  ListTodo,
  MessageCircleQuestion,
  MousePointerClick,
  UsersRound,
  type LucideIcon
} from 'lucide-react'
import type { WorkflowRunOrigin, WorkflowRunStatus, WorkflowStepStatus } from '@shared/types'
import { CATEGORY_COLORS, STATUS_COLORS } from '@renderer/theme/semantic'

export type RunChipState = WorkflowRunStatus | WorkflowStepStatus | 'nao_chegou' | 'recusada'

export const RUN_STATES: Record<
  RunChipState,
  { label: string; icon: LucideIcon; colors: (typeof STATUS_COLORS)['inbox'] }
> = {
  fila: { label: 'Na fila', icon: Clock, colors: STATUS_COLORS.inbox },
  rodando: { label: 'Rodando', icon: CirclePlay, colors: STATUS_COLORS.executando },
  pausada: { label: 'Pausada', icon: CirclePause, colors: STATUS_COLORS.aguardando },
  aguardando: {
    label: 'Aguardando você',
    icon: MessageCircleQuestion,
    colors: STATUS_COLORS.aguardando
  },
  ok: { label: 'Concluída', icon: CircleCheck, colors: STATUS_COLORS.finalizada },
  falhou: { label: 'Falhou', icon: CircleX, colors: CATEGORY_COLORS.urgente },
  cancelada: { label: 'Cancelada', icon: Ban, colors: STATUS_COLORS.inbox },
  nao_chegou: { label: 'Não chegou', icon: CircleDashed, colors: STATUS_COLORS.inbox },
  recusada: { label: 'Recusada', icon: CircleSlash, colors: STATUS_COLORS.inbox }
}

export const RUN_ORIGINS: Record<WorkflowRunOrigin, { label: string; icon: LucideIcon }> = {
  manual: { label: 'Manual', icon: MousePointerClick },
  agenda: { label: 'Agenda', icon: CalendarClock },
  task: { label: 'Task', icon: ListTodo },
  mcp: { label: 'MCP', icon: Cable },
  time: { label: 'Time', icon: UsersRound },
  membro: { label: 'Membro do time', icon: Forward }
}
