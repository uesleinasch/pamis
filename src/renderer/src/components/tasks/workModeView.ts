import { modelLabel, type ResolvedWorkMode, type WorkModeSource } from '@shared/workMode'

export const WORK_MODE_ORIGIN: Record<Exclude<WorkModeSource, 'own'>, string> = {
  parent: 'da tarefa pai',
  project: 'do projeto',
  default: 'padrão'
}

export function workModeSummary(mode: ResolvedWorkMode): string {
  const max = mode.max_subagents.value
  return [
    mode.method.value !== 'auto' && mode.method.value.toUpperCase(),
    mode.portal.value && 'Portal',
    mode.subagents.value && `${max} ${max === 1 ? 'subagente' : 'subagentes'}`,
    mode.parallel.value && 'paralelo',
    mode.model.value && modelLabel(mode.model.value)
  ]
    .filter(Boolean)
    .join(' · ')
}
