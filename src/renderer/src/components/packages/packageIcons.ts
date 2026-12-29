import { Bot, Puzzle, UsersRound, Waypoints, type LucideIcon } from 'lucide-react'
import type { PackageKind } from '@shared/packageTypes'

export const KIND_ICON: Record<PackageKind, LucideIcon> = {
  team: UsersRound,
  workflow: Waypoints,
  agent: Bot,
  skill: Puzzle
}
