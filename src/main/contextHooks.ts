import { lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { writeTextAtomic } from './jsonConfigFile'
import { FILE_TOOLS } from './mcp/hookContext'

export interface HookInstall {
  /** Caminho da ponte na pasta de dados: é ele que separa esta instalação das outras (dev, empacotado). */
  bridge: string
  command: string
}

interface Hook {
  command?: string
}
interface Group {
  hooks: Hook[]
}
interface Settings {
  hooks?: Record<string, Group[]>
}

const SHAPE = z.looseObject({
  hooks: z
    .record(
      z.string(),
      z.array(z.looseObject({ hooks: z.array(z.looseObject({ command: z.string().optional() })) }))
    )
    .optional()
})

const EVENTS = [
  { event: 'SessionStart', timeout: 5 },
  { event: 'SubagentStart', timeout: 5 },
  { event: 'PostToolUse', matcher: FILE_TOOLS.join('|'), timeout: 2 }
]

const HOOK_COMMAND = /(?:"((?:\\.|[^"\\])*)"|'([^']*)'|(\S+))\s+hook(?=\s|$)/

export class InvalidClaudeSettings extends Error {}

function parse(text: string | null): Settings {
  let settings: unknown
  try {
    settings = JSON.parse(text ?? '{}')
  } catch {
    throw new InvalidClaudeSettings('JSON inválido')
  }
  // O resultado do zod reordena as chaves: aqui ele só confere, e o objeto original segue.
  if (!SHAPE.safeParse(settings).success) throw new InvalidClaudeSettings('formato inesperado')
  return settings as Settings
}

function isOurs(hook: Hook, bridge: string): boolean {
  const [, quoted, single, bare] = HOOK_COMMAND.exec(hook.command ?? '') ?? []
  return (quoted?.replace(/\\(.)/g, '$1') ?? single ?? bare) === bridge
}

export function contextHooksState(
  text: string | null,
  { bridge, command }: HookInstall
): { on: boolean; outdated: boolean } {
  const { hooks = {} } = parse(text)
  const ours = EVENTS.map(({ event }) =>
    (hooks[event] ?? []).flatMap((group) => group.hooks.filter((hook) => isOurs(hook, bridge)))
  )
  const on = ours.every((found) => found.length > 0)
  return { on, outdated: on && ours.flat().some((hook) => hook.command !== command) }
}

function withoutOurs(hooks: Record<string, Group[]>, bridge: string): Record<string, Group[]> {
  return Object.fromEntries(
    Object.entries(hooks).flatMap(([event, groups]) => {
      const left = groups.flatMap((group) => {
        const kept = group.hooks.filter((hook) => !isOurs(hook, bridge))
        if (kept.length === group.hooks.length) return [group]
        return kept.length > 0 ? [{ ...group, hooks: kept }] : []
      })
      return groups.length > 0 && left.length === 0 ? [] : [[event, left]]
    })
  )
}

/** O texto novo do settings.json; o mesmo texto quando não há o que mudar. */
export function toggleContextHooks(
  text: string | null,
  { bridge, command }: HookInstall,
  on: boolean
): string | null {
  const settings = parse(text)
  const before = JSON.stringify(settings)
  const indent =
    /\n([ \t]+)"/.exec(text ?? '')?.[1] ?? (Object.keys(settings).length > 0 ? undefined : 2)

  const hooks = withoutOurs(settings.hooks ?? {}, bridge)
  if (on) {
    for (const { event, matcher, timeout } of EVENTS) {
      const group = { matcher, hooks: [{ type: 'command', command, timeout }] }
      hooks[event] = [...(hooks[event] ?? []), group]
    }
  }
  const emptied = Object.keys(settings.hooks ?? {}).length > 0 && Object.keys(hooks).length === 0
  if (emptied) delete settings.hooks
  else if (on || settings.hooks) settings.hooks = hooks

  if (JSON.stringify(settings) === before) return text
  const end = text === null ? '\n' : /\s*$/.exec(text)![0]
  return JSON.stringify(settings, null, indent) + end
}

export const claudeSettingsFile = (home: string): string => join(home, '.claude', 'settings.json')

function read(file: string): string | null {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export function areContextHooksOn(file: string, install: HookInstall): boolean {
  try {
    return contextHooksState(read(file), install).on
  } catch {
    return false
  }
}

export function setContextHooks(file: string, install: HookInstall, on: boolean): void {
  const text = read(file)
  const next = toggleContextHooks(text, install, on)
  if (next === null || next === text) return
  mkdirSync(dirname(file), { recursive: true })
  const present = lstatSync(file, { throwIfNoEntry: false })
  const target = present ? realpathSync(file) : file
  writeTextAtomic(target, next, present ? lstatSync(target).mode & 0o777 : 0o600)
}

/** Depois de uma atualização o executável pode ter mudado de lugar. Nunca liga o que estava desligado. */
export function repairContextHooks(file: string, install: HookInstall): void {
  let outdated = false
  try {
    outdated = contextHooksState(read(file), install).outdated
  } catch {
    return
  }
  if (outdated) setContextHooks(file, install, true)
}
