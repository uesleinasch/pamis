import {
  BadgeCheck,
  CircleDashed,
  FileClock,
  Scale,
  Signpost,
  TriangleAlert,
  UserRound,
  type LucideIcon
} from 'lucide-react'
import type { MemoryKind, MemorySource, MemorySuggestion } from '@shared/memory'

export const KIND_META: Record<
  MemoryKind,
  { label: string; plural: string; icon: LucideIcon; hint: string }
> = {
  regra: {
    label: 'Regra',
    plural: 'Regras',
    icon: Scale,
    hint: 'Como o trabalho deve ser feito'
  },
  armadilha: {
    label: 'Armadilha',
    plural: 'Armadilhas',
    icon: TriangleAlert,
    hint: 'O que já deu errado e volta a dar'
  },
  decisao: {
    label: 'Decisão',
    plural: 'Decisões',
    icon: Signpost,
    hint: 'O que foi escolhido e por quê'
  }
}

export const SOURCE_META: Record<MemorySource, { label: string; icon: LucideIcon }> = {
  usuario: { label: 'Você', icon: UserRound },
  comprovado: { label: 'Agente, com prova', icon: BadgeCheck },
  agente: { label: 'Agente, sem prova', icon: CircleDashed }
}

export const MARK_META = {
  conferir: { label: 'A conferir', icon: FileClock, colors: 'aguardando' },
  semprova: { label: 'Sem prova', icon: CircleDashed, colors: 'inbox' }
} as const

export const SUGGESTION_META: Record<
  MemorySuggestion['source'],
  { label: string; icon: LucideIcon }
> = {
  comprovado: { label: 'Achado comprovado', icon: BadgeCheck },
  agente: SOURCE_META.agente
}

export const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
