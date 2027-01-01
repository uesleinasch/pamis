import { LIMITS, TRUNCATION_MARK } from './limits'
import { accessLabel } from './toolAccess'

export interface ApiTool {
  name: string
  title?: string
  description?: string
  inputSchema?: unknown
}

type Schema = Record<string, unknown>

const MAX_SEARCH_HITS = 8
const OTHER_GROUP = 'Outras'

export const API_GROUPS: Record<string, string[]> = {
  Tarefas: [
    'search_tasks',
    'get_task',
    'create_task',
    'update_task',
    'bulk_update_tasks',
    'delete_tasks',
    'organize_overview',
    'task_dependencies',
    'task_history',
    'task_findings',
    'task_graph',
    'work_session',
    'parallel_guide',
    'task_capsule',
    'search'
  ],
  Estrutura: ['list_structure', 'manage_structure', 'project_milestones', 'task_sequence'],
  Tempo: ['timer', 'time_report', 'time_entries'],
  'Notas e desenho': [
    'read_notes',
    'write_notes',
    'read_drawing',
    'drawing_guide',
    'write_drawing'
  ],
  Cadernos: [
    'list_notebooks',
    'search_pages',
    'read_page',
    'create_page',
    'write_page',
    'delete_page',
    'manage_notebooks',
    'project_memory'
  ],
  Planejamento: ['agenda', 'plan_day', 'weekly_review', 'briefing'],
  Integrações: ['integrations'],
  'App e Feed': ['server_info', 'notify', 'open_in_app', 'feed'],
  'Workflows e times': [
    'run_workflow',
    'workflow_runs',
    'project_delivery',
    'team_queue',
    'workflow_packages',
    'list_workflows',
    'workflow_guide',
    'manage_agents',
    'manage_teams',
    'write_workflow'
  ]
}

export function groupOf(name: string): string {
  return Object.keys(API_GROUPS).find((group) => API_GROUPS[group].includes(name)) ?? OTHER_GROUP
}

const isSchema = (value: unknown): value is Schema =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

function docComment(text: string | undefined, indent: string): string {
  if (!text) return ''
  const lines = text.replace(/\*\//g, '*\\/').split('\n')
  if (lines.length === 1) return `${indent}/** ${lines[0]} */\n`
  return `${indent}/**\n${lines.map((line) => `${indent} * ${line}`.trimEnd()).join('\n')}\n${indent} */\n`
}

function descriptionOf(schema: Schema): string | undefined {
  if (typeof schema.description === 'string') return schema.description
  const members = [schema.anyOf, schema.oneOf].find(Array.isArray) as unknown[] | undefined
  const described = members?.find((m) => isSchema(m) && typeof m.description === 'string')
  return described ? ((described as Schema).description as string) : undefined
}

function union(types: string[]): string {
  const unique = [...new Set(types)]
  return unique.includes('unknown') ? 'unknown' : unique.join(' | ')
}

function arrayOf(item: string): string {
  return /^[\w$"]+$/.test(item) ? `${item}[]` : `Array<${item}>`
}

function objectType(schema: Schema, indent: string): string {
  const properties = isSchema(schema.properties) ? schema.properties : {}
  const names = Object.keys(properties)
  const extra = schema.additionalProperties
  if (names.length === 0) {
    if (extra === false) return 'Record<string, never>'
    return `Record<string, ${extra === undefined || extra === true ? 'unknown' : jsonSchemaToTs(extra, indent)}>`
  }
  const required = new Set(Array.isArray(schema.required) ? schema.required : [])
  const inner = `${indent}  `
  const lines = names.map((name) => {
    const property = properties[name]
    const key = IDENTIFIER.test(name) ? name : JSON.stringify(name)
    const doc = isSchema(property) ? docComment(descriptionOf(property), inner) : ''
    return `${doc}${inner}${key}${required.has(name) ? '' : '?'}: ${jsonSchemaToTs(property, inner)}`
  })
  if (extra !== undefined && extra !== false) lines.push(`${inner}[key: string]: unknown`)
  return `{\n${lines.join('\n')}\n${indent}}`
}

function typeName(type: unknown, schema: Schema, indent: string): string {
  switch (type) {
    case 'string':
      return 'string'
    case 'number':
    case 'integer':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'null':
      return 'null'
    case 'array':
      return arrayOf(schema.items === undefined ? 'unknown' : jsonSchemaToTs(schema.items, indent))
    case 'object':
      return objectType(schema, indent)
    default:
      return 'unknown'
  }
}

export function jsonSchemaToTs(schema: unknown, indent = ''): string {
  if (!isSchema(schema)) return 'unknown'
  if ('const' in schema) return JSON.stringify(schema.const) ?? 'unknown'
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    return union(schema.enum.map((value) => JSON.stringify(value) ?? 'unknown'))
  }
  const members = [schema.anyOf, schema.oneOf].find(Array.isArray) as unknown[] | undefined
  if (members && members.length > 0) return union(members.map((m) => jsonSchemaToTs(m, indent)))
  if (Array.isArray(schema.type)) return union(schema.type.map((t) => typeName(t, schema, indent)))
  if (schema.type === undefined && isSchema(schema.properties)) return objectType(schema, indent)
  return typeName(schema.type, schema, indent)
}

export function toolDeclaration(tool: ApiTool): string {
  const doc = docComment(tool.description ?? tool.title, '')
  const schema = isSchema(tool.inputSchema) ? tool.inputSchema : {}
  const properties = isSchema(schema.properties) ? Object.keys(schema.properties) : []
  if (properties.length === 0) return `${doc}${tool.name}(): Promise<unknown>`
  const required = Array.isArray(schema.required) && schema.required.length > 0
  return `${doc}${tool.name}(args${required ? '' : '?'}: ${objectType(schema, '')}): Promise<unknown>`
}

export function apiIndex(tools: ApiTool[]): string {
  const groups = [...Object.keys(API_GROUPS), OTHER_GROUP]
  return groups
    .map((group) => {
      const lines = tools
        .filter((tool) => groupOf(tool.name) === group)
        .map(
          (tool) =>
            `${tool.title ? `${tool.name} — ${tool.title}` : tool.name} (${accessLabel(tool.name)})`
        )
      return lines.length ? `## ${group}\n${lines.join('\n')}` : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

function normalize(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function score(tool: ApiTool, words: string[]): number {
  const schema = isSchema(tool.inputSchema) ? tool.inputSchema : {}
  const params = isSchema(schema.properties) ? Object.keys(schema.properties).join(' ') : ''
  const fields: [string, number][] = [
    [normalize(tool.name), 4],
    [normalize(tool.title ?? ''), 3],
    [normalize(params), 2],
    [normalize(tool.description ?? ''), 1]
  ]
  return words.reduce(
    (total, word) =>
      total + fields.reduce((sum, [text, weight]) => sum + (text.includes(word) ? weight : 0), 0),
    0
  )
}

function capOutput(text: string): string {
  if (text.length <= LIMITS.maxResultChars) return text
  return `${text.slice(0, LIMITS.maxResultChars)}\n${TRUNCATION_MARK} peça menos tools por vez`
}

export function searchApi(tools: ApiTool[], request: { query?: string; names?: string[] }): string {
  const names = request.names ?? []
  const words = normalize(request.query ?? '')
    .split(/\s+/)
    .filter(Boolean)
  if (names.length === 0 && words.length === 0) return capOutput(apiIndex(tools))

  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  const picked = names.map((name) => byName.get(name) ?? name)
  const hits = tools
    .map((tool) => ({ tool, score: score(tool, words) }))
    .filter((hit) => hit.score > 0 && !names.includes(hit.tool.name))
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_SEARCH_HITS)
    .map((hit) => hit.tool)

  const blocks = [...picked, ...hits].map((entry) =>
    typeof entry === 'string'
      ? `// ${entry}: não existe`
      : `// ${accessLabel(entry.name)}\n${toolDeclaration(entry)}`
  )
  if (blocks.length === 0) return 'Nada encontrado. Chame sem argumentos para ver o índice.'
  return capOutput(blocks.join('\n\n'))
}
