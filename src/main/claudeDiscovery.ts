import { readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { ClaudeDiscovery, ClaudeItem, ClaudeItemSource } from '@shared/types'

export interface DiscoveryFs {
  /** Nomes dentro da pasta; [] se ela não existe. */
  readDir: (path: string) => string[]
  /** Conteúdo do arquivo; null se ele não existe. */
  readFile: (path: string) => string | null
}

interface InstalledPlugin {
  scope?: string
  projectPath?: string
  installPath?: string
}

export function parseFrontmatter(text: string): Record<string, string> {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return {}
  const fields: Record<string, string> = {}
  let key: string | null = null
  for (const line of lines.slice(1)) {
    if (line.trim() === '---') break
    const match = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line)
    if (match) {
      key = match[1]
      const value = match[2].trim()
      fields[key] = /^[|>][-+]?$/.test(value) ? '' : unquote(value)
    } else if (key && /^\s+\S/.test(line)) {
      fields[key] = `${fields[key]} ${line.trim()}`.trim()
    }
  }
  return fields
}

/** O campo `tools` do arquivo: separado por vírgula, entre colchetes ou um por linha com "-". */
export function parseToolList(value: string): string[] {
  const tools = value
    .replace(/^\[|\]$/g, '')
    .replace(/^-\s+/, '')
    .split(/(?:,|\s-\s)(?![^(]*\))/)
    .map((tool) => unquote(tool.trim()))
    .filter((tool) => tool && tool !== '*')
  return [...new Set(tools)]
}

function unquote(value: string): string {
  if (value.length >= 2 && /^(["']).*\1$/.test(value)) {
    if (value.startsWith('"')) {
      try {
        return JSON.parse(value)
      } catch {
        return value.slice(1, -1)
      }
    }
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

function item(
  fs: DiscoveryFs,
  path: string,
  fallbackName: string,
  source: ClaudeItemSource,
  plugin: string | null,
  project: string | null
): ClaudeItem | null {
  const text = fs.readFile(path)
  if (text === null) return null
  const meta = parseFrontmatter(text)
  const base = meta.name?.trim() || fallbackName
  const model = meta.model?.trim()
  return {
    name: plugin ? `${plugin}:${base}` : base,
    description: meta.description?.trim() ?? '',
    model: model && model !== 'inherit' ? model : null,
    source,
    plugin,
    project,
    path
  }
}

function scan(
  fs: DiscoveryFs,
  root: string,
  source: ClaudeItemSource,
  plugin: string | null,
  project: string | null = null
): ClaudeDiscovery {
  const agentsDir = join(root, 'agents')
  const skillsDir = join(root, 'skills')
  const agents = fs
    .readDir(agentsDir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => item(fs, join(agentsDir, f), f.slice(0, -3), source, plugin, project))
  const skills = fs
    .readDir(skillsDir)
    .map((d) => item(fs, join(skillsDir, d, 'SKILL.md'), d, source, plugin, project))
  return {
    agents: agents.filter((a): a is ClaudeItem => a !== null),
    skills: skills.filter((s): s is ClaudeItem => s !== null)
  }
}

/** O Claude Code só carrega o plugin com `true` em enabledPlugins; o arquivo seguinte vence o anterior. */
function enabledPlugins(fs: DiscoveryFs, files: string[]): Record<string, unknown> {
  const merged: Record<string, unknown> = {}
  for (const file of files) {
    try {
      Object.assign(merged, JSON.parse(fs.readFile(file) ?? '{}').enabledPlugins)
    } catch {
      continue
    }
  }
  return merged
}

function installedPlugins(
  fs: DiscoveryFs,
  home: string,
  projectDirs: ReadonlySet<string>
): { name: string; path: string }[] {
  const text = fs.readFile(join(home, '.claude', 'plugins', 'installed_plugins.json'))
  if (!text) return []
  let plugins: Record<string, InstalledPlugin[]>
  try {
    plugins = (JSON.parse(text) as { plugins?: Record<string, InstalledPlugin[]> }).plugins ?? {}
  } catch {
    return []
  }
  const userEnabled = enabledPlugins(fs, [join(home, '.claude', 'settings.json')])
  const enabledFor = (project: string): Record<string, unknown> => ({
    ...userEnabled,
    ...enabledPlugins(fs, [
      join(project, '.claude', 'settings.json'),
      join(project, '.claude', 'settings.local.json')
    ])
  })
  const found: { name: string; path: string }[] = []
  for (const [key, installs] of Object.entries(plugins)) {
    const install = (Array.isArray(installs) ? installs : []).find((i) => {
      if (!i.installPath) return false
      if (i.scope === 'user') return userEnabled[key] === true
      return (
        !!i.projectPath && projectDirs.has(i.projectPath) && enabledFor(i.projectPath)[key] === true
      )
    })
    if (install?.installPath) found.push({ name: key.split('@')[0], path: install.installPath })
  }
  return found
}

export interface ClaudeProjectDir {
  name: string
  dir: string
}

/** Agentes e skills do usuário (~/.claude), das pastas dos projetos (<pasta>/.claude) e dos plugins instalados. */
export function discoverClaude(opts: {
  home: string
  projects: readonly ClaudeProjectDir[]
  fs: DiscoveryFs
}): ClaudeDiscovery {
  const { home, fs } = opts
  const userRoot = join(home, '.claude')
  const projects = new Map<string, string>()
  for (const p of opts.projects) {
    const dir = p.dir.replace(/\/+$/, '')
    if (dir && join(dir, '.claude') !== userRoot && !projects.has(dir)) projects.set(dir, p.name)
  }
  const parts = [
    scan(fs, userRoot, 'usuario', null),
    ...[...projects].map(([dir, name]) => scan(fs, join(dir, '.claude'), 'projeto', null, name)),
    ...installedPlugins(fs, home, new Set(projects.keys())).map((p) =>
      scan(fs, p.path, 'plugin', p.name)
    )
  ]
  const firstByName = (items: ClaudeItem[]): ClaudeItem[] => {
    const byName = new Map<string, ClaudeItem>()
    for (const i of items) if (!byName.has(i.name)) byName.set(i.name, i)
    return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
  }
  return {
    agents: firstByName(parts.flatMap((p) => p.agents)),
    skills: firstByName(parts.flatMap((p) => p.skills))
  }
}

export const diskFs: DiscoveryFs = {
  readDir: (path) => {
    try {
      return readdirSync(path)
    } catch {
      return []
    }
  },
  readFile: (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  }
}

export const discoverInstalledClaude = (projects: readonly ClaudeProjectDir[]): ClaudeDiscovery =>
  discoverClaude({ home: homedir(), projects, fs: diskFs })

export function isDiscoveredFile(found: ClaudeDiscovery, path: unknown): path is string {
  return typeof path === 'string' && [...found.agents, ...found.skills].some((i) => i.path === path)
}
