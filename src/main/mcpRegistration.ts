import type { McpMigrationResult } from '@shared/types'

export const MCP_NAME = 'pamis'
export const LEGACY_MCP_NAMES = ['crafytask', 'ticktask']

export interface ClaudeRun {
  code: number
  output: string
}

export type ClaudeRunner = (args: string[]) => Promise<ClaudeRun>

export function registrationArgs(execPath: string, bridge: string): string[] {
  return [
    'mcp',
    'add',
    MCP_NAME,
    '--scope',
    'user',
    '--env',
    'ELECTRON_RUN_AS_NODE=1',
    '--',
    execPath,
    bridge
  ]
}

export function registrationCommand(execPath: string, bridge: string): string {
  return `claude mcp add pamis --scope user --env ELECTRON_RUN_AS_NODE=1 -- "${execPath}" "${bridge}"`
}

async function isRegistered(run: ClaudeRunner, name: string): Promise<boolean> {
  return (await run(['mcp', 'get', name])).code === 0
}

export async function findLegacyRegistrations(run: ClaudeRunner): Promise<string[]> {
  const found: string[] = []
  for (const name of LEGACY_MCP_NAMES) if (await isRegistered(run, name)) found.push(name)
  return found
}

function failure(step: string, result: ClaudeRun): McpMigrationResult {
  const detail = result.output.trim().split('\n').pop()?.trim()
  return { ok: false, error: detail ? `${step}: ${detail}` : step }
}

export async function migrateRegistration(
  run: ClaudeRunner,
  addArgs: string[]
): Promise<McpMigrationResult> {
  const legacy = await findLegacyRegistrations(run)
  if (!(await isRegistered(run, MCP_NAME))) {
    const added = await run(addArgs)
    if (added.code !== 0) return failure(`Falha ao adicionar ${MCP_NAME}`, added)
  }
  for (const name of legacy) {
    const removed = await run(['mcp', 'remove', name, '--scope', 'user'])
    if (removed.code !== 0) return failure(`Falha ao remover ${name}`, removed)
  }
  return { ok: true }
}
