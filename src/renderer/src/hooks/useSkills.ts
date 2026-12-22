import type { AgentSkill } from '@shared/types'
import { useLiveLoad, type LiveLoad, type LiveLoadOptions } from './useLiveLoad'

const listSkills = (): Promise<AgentSkill[]> => window.api.listSkills()
const OPTIONS: LiveLoadOptions = { what: 'as skills', on: { workflows: true } }

export function useSkills(): AgentSkill[] | null {
  return useLiveLoad('skills', listSkills, OPTIONS).data ?? null
}

export function useSkillsLoad(): LiveLoad<AgentSkill[]> {
  return useLiveLoad('skills', listSkills, { ...OPTIONS, firstError: 'state' })
}
