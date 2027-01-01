import { readdirSync, readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { ToolKind } from '@shared/recommendedTools'
import { findClaudeAgent } from '@shared/claudeAgents'
import { stripFrontmatter } from '@shared/catalogMarkdown'
import type {
  Agent,
  ClaudeDiscovery,
  ClaudeItem,
  ClaudeItemSource,
  ClaudeTool
} from '@shared/types'

export interface DiscoveryFs {
  /** Nomes dentro da pasta; [] se ela não existe. */
  readDir: (path: string) => string[]
  /** Conteúdo do arquivo; null se ele não existe. */
  readFile: (path: string) => string | null
  /** Caminho sem links simbólicos; null se ele não existe. */
  realPath: (path: string) => string | null
}

type Json = Record<string, unknown>

const isJson = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const asList = (value: unknown): unknown[] =>
  value === undefined ? [] : Array.isArray(value) ? value : [value]

function readJson(fs: DiscoveryFs, path: string): Json {
  try {
    const value: unknown = JSON.parse(fs.readFile(path) ?? '')
    return isJson(value) ? value : {}
  } catch {
    return {}
  }
}

/** Só lê o que, resolvidos os links simbólicos, continua dentro da pasta. */
function confined(fs: DiscoveryFs, root: string): DiscoveryFs {
  const realRoot = fs.realPath(root)
  const inside = (path: string): boolean => {
    const real = fs.realPath(path)
    return (
      real !== null && realRoot !== null && (real === realRoot || real.startsWith(`${realRoot}/`))
    )
  }
  return {
    readDir: (path) => (inside(path) ? fs.readDir(path) : []),
    readFile: (path) => (inside(path) ? fs.readFile(path) : null),
    realPath: fs.realPath
  }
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

const isItem = (value: ClaudeItem | null): value is ClaudeItem => value !== null

const agentFiles = (fs: DiscoveryFs, dir: string): string[] =>
  fs
    .readDir(dir)
    .filter((f) => f.endsWith('.md'))
    .map((f) => join(dir, f))

const skillDirs = (fs: DiscoveryFs, dir: string): string[] =>
  fs.readDir(dir).map((d) => join(dir, d))

function scan(
  fs: DiscoveryFs,
  root: string,
  source: ClaudeItemSource,
  project: string | null = null
): ClaudeDiscovery {
  return {
    agents: agentFiles(fs, join(root, 'agents'))
      .map((f) => item(fs, f, basename(f, '.md'), source, null, project))
      .filter(isItem),
    skills: skillDirs(fs, join(root, 'skills'))
      .map((d) => item(fs, join(d, 'SKILL.md'), basename(d), source, null, project))
      .filter(isItem)
  }
}

interface Plugin {
  name: string
  path: string
  /** Pasta do projeto em que ele foi instalado; null se é do usuário. */
  projectDir: string | null
}

const pluginManifest = (fs: DiscoveryFs, root: string): Json =>
  readJson(fs, join(root, '.claude-plugin', 'plugin.json'))

/** Caminhos que o manifesto declara: sempre relativos à pasta do plugin, com "./" no início. */
const declaredPaths = (root: string, value: unknown): string[] =>
  asList(value)
    .filter((path): path is string => typeof path === 'string' && /^\.(\/|$)/.test(path))
    .map((path) => join(root, path).replace(/\/$/, ''))

/** `skills` soma à pasta padrão; `agents` e `commands` a substituem. */
function scanPlugin(diskAccess: DiscoveryFs, plugin: Plugin): ClaudeDiscovery {
  const root = plugin.path
  const fs = confined(diskAccess, root)
  const manifest = pluginManifest(fs, root)
  const hasSkill = (dir: string): boolean => fs.readFile(join(dir, 'SKILL.md')) !== null
  const declared = declaredPaths(root, manifest.skills)
  const folders = [join(root, 'skills'), ...declared]
  const skills = folders.flatMap((dir) => (hasSkill(dir) ? [dir] : skillDirs(fs, dir)))
  if (manifest.skills === undefined && !fs.readDir(join(root, 'skills')).length) skills.push(root)
  const agents =
    manifest.agents === undefined
      ? agentFiles(fs, join(root, 'agents'))
      : declaredPaths(root, manifest.agents).filter((f) => f.endsWith('.md'))
  return {
    agents: agents
      .map((f) => item(fs, f, basename(f, '.md'), 'plugin', plugin.name, null))
      .filter(isItem),
    skills: skills
      .map((d) =>
        item(
          fs,
          join(d, 'SKILL.md'),
          d === root ? plugin.name : basename(d),
          'plugin',
          plugin.name,
          null
        )
      )
      .filter(isItem)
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
): Plugin[] {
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
  const found: Plugin[] = []
  for (const [key, installs] of Object.entries(plugins)) {
    const install = (Array.isArray(installs) ? installs : []).find((i) => {
      if (!i.installPath) return false
      if (i.scope === 'user') return userEnabled[key] === true
      return (
        !!i.projectPath && projectDirs.has(i.projectPath) && enabledFor(i.projectPath)[key] === true
      )
    })
    if (install?.installPath) {
      const path = install.installPath
      const { name } = pluginManifest(confined(fs, path), path)
      found.push({
        name: typeof name === 'string' && name ? name : key.split('@')[0],
        path,
        projectDir: install.scope === 'user' ? null : (install.projectPath ?? null)
      })
    }
  }
  return found
}

export interface ClaudeProjectDir {
  name: string
  dir: string
}

function projectNames(home: string, list: readonly ClaudeProjectDir[]): Map<string, string> {
  const projects = new Map<string, string>()
  for (const p of list) {
    const dir = p.dir.replace(/\/+$/, '')
    if (dir && dir !== home && !projects.has(dir)) projects.set(dir, p.name)
  }
  return projects
}

/** Agentes e skills do usuário (~/.claude), das pastas dos projetos (<pasta>/.claude) e dos plugins instalados. */
export function discoverClaude(opts: {
  home: string
  projects: readonly ClaudeProjectDir[]
  fs: DiscoveryFs
}): ClaudeDiscovery {
  const { home, fs } = opts
  const projects = projectNames(home, opts.projects)
  const parts = [
    scan(fs, join(home, '.claude'), 'usuario'),
    ...[...projects].map(([dir, name]) => scan(fs, join(dir, '.claude'), 'projeto', name)),
    ...installedPlugins(fs, home, new Set(projects.keys())).map((p) => scanPlugin(fs, p))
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

interface Command {
  name: string
  description: string
}

const MAX_COMMAND_DEPTH = 5

const commandDescription = (fs: DiscoveryFs, path: string): string =>
  parseFrontmatter(fs.readFile(path) ?? '').description?.trim() ?? ''

function commandFiles(fs: DiscoveryFs, dir: string, prefix = '', depth = 0): Command[] {
  return fs.readDir(dir).flatMap((entry) => {
    const path = join(dir, entry)
    if (entry.endsWith('.md') && fs.readFile(path) !== null)
      return [{ name: prefix + basename(entry, '.md'), description: commandDescription(fs, path) }]
    return depth < MAX_COMMAND_DEPTH ? commandFiles(fs, path, `${prefix}${entry}:`, depth + 1) : []
  })
}

function pluginCommands(fs: DiscoveryFs, root: string, declared: unknown): Command[] {
  if (declared === undefined) return commandFiles(fs, join(root, 'commands'))
  if (isJson(declared))
    return Object.entries(declared).map(([name, value]) => {
      const { description, source } = isJson(value) ? value : {}
      const [file] = declaredPaths(root, source)
      return {
        name,
        description:
          typeof description === 'string' ? description : file ? commandDescription(fs, file) : ''
      }
    })
  return declaredPaths(root, declared).flatMap((path) =>
    fs.readFile(path) !== null
      ? [{ name: basename(path, '.md'), description: commandDescription(fs, path) }]
      : commandFiles(fs, path)
  )
}

/** Só os nomes: a configuração de um servidor pode ter token em env, headers, args ou url. */
const serverNames = (config: Json): string[] =>
  Object.keys(isJson(config.mcpServers) ? config.mcpServers : {})

const pluginServers = (fs: DiscoveryFs, root: string, declared: unknown): string[] => [
  ...serverNames(readJson(fs, join(root, '.mcp.json'))),
  ...asList(declared).flatMap((value) =>
    isJson(value)
      ? Object.keys(value)
      : declaredPaths(root, value).flatMap((path) => serverNames(readJson(fs, path)))
  )
]

const isMod = (fs: DiscoveryFs, root: string, declared: unknown): boolean =>
  [join(root, 'hooks', 'hooks.json'), ...declaredPaths(root, declared)].some(
    (path) => asList(readJson(fs, path).modules).length > 0
  )

/** Tudo o que se pode recomendar numa tarefa: do usuário, da pasta do projeto e dos plugins ligados. */
export function discoverClaudeTools(opts: {
  home: string
  projects: readonly ClaudeProjectDir[]
  fs: DiscoveryFs
}): ClaudeTool[] {
  const { home, fs } = opts
  const projects = projectNames(home, opts.projects)
  const found = new Map<string, ClaudeTool>()
  const add = (
    kind: ToolKind,
    name: string,
    from: Pick<ClaudeTool, 'source'> & Partial<Pick<ClaudeTool, 'plugin' | 'project'>>,
    description = ''
  ): void => {
    const id = `${kind}:${name}`
    if (name && !found.has(id))
      found.set(id, { id, kind, name, description, plugin: null, project: null, ...from })
  }

  const { agents, skills } = discoverClaude(opts)
  for (const [kind, items] of [
    ['agent', agents],
    ['skill', skills]
  ] as const)
    for (const { name, source, plugin, project, description } of items)
      add(kind, name, { source, plugin, project }, description)

  const userConfig = readJson(fs, join(home, '.claude.json'))
  const localConfig = isJson(userConfig.projects) ? userConfig.projects : {}
  const folders = [
    { dir: home, from: { source: 'usuario' as const }, servers: serverNames(userConfig) },
    ...[...projects].map(([dir, project]) => ({
      dir,
      from: { source: 'projeto' as const, project },
      servers: [
        ...serverNames(readJson(fs, join(dir, '.mcp.json'))),
        ...serverNames(isJson(localConfig[dir]) ? localConfig[dir] : {})
      ]
    }))
  ]
  for (const { dir, from, servers } of folders) {
    for (const command of commandFiles(fs, join(dir, '.claude', 'commands')))
      add('command', command.name, from, command.description)
    for (const name of servers) add('mcp', name, from)
  }

  for (const plugin of installedPlugins(fs, home, new Set(projects.keys()))) {
    const root = plugin.path
    const files = confined(fs, root)
    const manifest = pluginManifest(files, root)
    const from = { source: 'plugin' as const, plugin: plugin.name }
    add(
      isMod(files, root, manifest.hooks) ? 'mod' : 'plugin',
      plugin.name,
      plugin.projectDir
        ? { source: 'projeto', project: projects.get(plugin.projectDir) ?? null }
        : { source: 'usuario' },
      typeof manifest.description === 'string' ? manifest.description.trim() : ''
    )
    for (const command of pluginCommands(files, root, manifest.commands))
      add('command', `${plugin.name}:${command.name}`, from, command.description)
    for (const name of pluginServers(files, root, manifest.mcpServers))
      add('mcp', `${plugin.name}:${name}`, from)
  }
  return [...found.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  )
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
  },
  realPath: (path) => {
    try {
      return realpathSync(path)
    } catch {
      return null
    }
  }
}

export const discoverInstalledTools = (projects: readonly ClaudeProjectDir[]): ClaudeTool[] =>
  discoverClaudeTools({ home: homedir(), projects, fs: diskFs })

export const discoverInstalledClaude = (projects: readonly ClaudeProjectDir[]): ClaudeDiscovery =>
  discoverClaude({ home: homedir(), projects, fs: diskFs })

export interface ClaudeAgentDefinition {
  description: string
  prompt: string
  tools?: string[]
  disallowedTools?: string[]
  model?: string
}

export function claudeAgentDefinition(text: string): ClaudeAgentDefinition {
  const meta = parseFrontmatter(text)
  const tools = parseToolList(meta.tools ?? '')
  const disallowedTools = parseToolList(meta.disallowedTools ?? '')
  const model = meta.model?.trim()
  return {
    description: meta.description?.trim() || meta.name?.trim() || '',
    prompt: stripFrontmatter(text).trim(),
    ...(tools.length ? { tools } : {}),
    ...(disallowedTools.length ? { disallowedTools } : {}),
    ...(model && model !== 'inherit' ? { model } : {})
  }
}

/** Definições para o --agents dos agentes do Claude Code usados no passo, pelo nome do Claude Code. */
export function claudeAgentDefinitions(
  agents: readonly (Pick<Agent, 'source' | 'external_name'> | null | undefined)[],
  found: readonly ClaudeItem[],
  fs: DiscoveryFs
): Record<string, ClaudeAgentDefinition> {
  const definitions: Record<string, ClaudeAgentDefinition> = {}
  for (const agent of agents) {
    const item = findClaudeAgent(agent, found)
    const text = item ? fs.readFile(item.path) : null
    if (item && text !== null) definitions[item.name] = claudeAgentDefinition(text)
  }
  return definitions
}

export function isDiscoveredFile(found: ClaudeDiscovery, path: unknown): path is string {
  return typeof path === 'string' && [...found.agents, ...found.skills].some((i) => i.path === path)
}
