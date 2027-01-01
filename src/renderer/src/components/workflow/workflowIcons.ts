import {
  ArrowDownToLine,
  Bot,
  CalendarClock,
  CornerDownRight,
  FlagTriangleRight,
  GitFork,
  ListTodo,
  MessageCircleQuestion,
  MessageSquareText,
  MousePointerClick,
  Rocket,
  Split,
  SquarePlus,
  SquareTerminal,
  UserRound,
  type LucideIcon
} from 'lucide-react'
import type { WorkflowNodeType } from '@shared/types'
import type { TriggerKind } from './workflowCentral'

export const NODE_ICONS: Record<WorkflowNodeType, LucideIcon> = {
  inicio: Rocket,
  agente: Bot,
  membro: UserRound,
  instrucao: MessageSquareText,
  condicao: Split,
  pergunta: MessageCircleQuestion,
  comando: SquareTerminal,
  fim: FlagTriangleRight
}

export const TRIGGER_ICONS: Record<TriggerKind, LucideIcon> = {
  entrada: ArrowDownToLine,
  agenda: CalendarClock,
  task: ListTodo,
  manual: MousePointerClick
}

export const SESSION_LABELS = {
  continuar: { icon: CornerDownRight, label: 'Continua a sessão' },
  nova: { icon: SquarePlus, label: 'Nova sessão' },
  bifurcar: { icon: GitFork, label: 'Bifurca a sessão' }
} as const
