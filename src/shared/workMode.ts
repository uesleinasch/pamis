export const WORK_METHODS = ['auto', 'tdd', 'sdd'] as const
export type WorkMethod = (typeof WORK_METHODS)[number]

export const MAX_SUBAGENTS = 10

export interface WorkMode {
  subagents: boolean
  max_subagents: number
  portal: boolean
  parallel: boolean
  method: WorkMethod
  plan_model: string | null
  model: string | null
}

export type WorkModePatch = Partial<WorkMode>
export type WorkModeChange = { [K in keyof WorkMode]?: WorkMode[K] | null }
export type WorkModeSource = 'own' | 'parent' | 'project' | 'default'
export type ResolvedWorkMode = {
  [K in keyof WorkMode]: { value: WorkMode[K]; source: WorkModeSource }
}

export const WORK_MODE_DEFAULTS: WorkMode = {
  subagents: false,
  max_subagents: 3,
  portal: false,
  parallel: false,
  method: 'auto',
  plan_model: null,
  model: null
}

export const KNOWN_MODELS = [
  'claude-fable-5-2',
  'claude-opus-5-6',
  'claude-opus-5-5',
  'claude-sonnet-5-6',
  'claude-haiku-5-5'
] as const

export const PORTAL_READER = 'pamis-leitor'
export const PORTAL_WRITER = 'pamis-escritor'

const MODEL_ID = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(-\d{8})?$/
const MODEL_NAME = /^(?:claude\s+)?([a-z]+)\s+(\d+)(?:\.(\d{1,2}))?$/i

export function modelLabel(id: string): string {
  const match = MODEL_ID.exec(id)
  if (!match) return id
  const [, family, major, minor, date] = match
  const version = minor ? `${major}.${minor}` : major
  return `${family[0].toUpperCase()}${family.slice(1)} ${version}${date ? ` (${date.slice(1)})` : ''}`
}

export const modelText = (id: string | null | undefined): string | null =>
  id?.trim() ? modelLabel(id.trim()) : null

export function modelAgentName(id: string): string {
  return id.replace(/^claude-/, 'pamis-')
}

export function exactModelId(text: string): string | null {
  const value = text.trim()
  if (MODEL_ID.test(value.toLowerCase())) return value.toLowerCase()
  const match = MODEL_NAME.exec(value)
  if (!match) return null
  const [, family, major, minor] = match
  return `claude-${family.toLowerCase()}-${major}${minor ? `-${minor}` : ''}`
}

export const MODEL_VERSION_ERROR = 'Informe o modelo com a versão, como Opus 5.6 ou claude-opus-5-6'

/** Valor a gravar: id com a versão. Apelido só passa se já estava gravado (`stored`). */
export function settleModel<T extends string | null | undefined>(
  next: T,
  stored: (string | null | undefined)[] = []
): T | string | null {
  if (next === undefined || next === null) return next
  if (stored.includes(next)) return next
  if (!next.trim()) return null
  const id = exactModelId(next)
  if (!id) throw new Error(`${MODEL_VERSION_ERROR}.`)
  return id
}

const isModelId = (value: unknown): boolean => typeof value === 'string' && MODEL_ID.test(value)

const VALID: { [K in keyof WorkMode]: (value: unknown) => boolean } = {
  subagents: (value) => typeof value === 'boolean',
  max_subagents: (value) =>
    Number.isInteger(value) && Number(value) >= 1 && Number(value) <= MAX_SUBAGENTS,
  portal: (value) => typeof value === 'boolean',
  parallel: (value) => typeof value === 'boolean',
  method: (value) => WORK_METHODS.some((method) => method === value),
  plan_model: isModelId,
  model: isModelId
}
const KEYS = Object.keys(VALID) as (keyof WorkMode)[]

export function parseWorkMode(raw: string | null | undefined): WorkModePatch {
  if (!raw) return {}
  try {
    const data = JSON.parse(raw) as Record<string, unknown> | null
    if (!data || typeof data !== 'object') return {}
    return Object.fromEntries(KEYS.filter((key) => VALID[key](data[key])).map((k) => [k, data[k]]))
  } catch {
    return {}
  }
}

export function serializeWorkMode(patch: WorkModeChange | null): string | null {
  const entries = KEYS.flatMap((key) => {
    const value = patch?.[key]
    if (value === undefined || value === null) return []
    const isModel = key === 'model' || key === 'plan_model'
    const stored = isModel ? exactModelId(String(value)) : value
    if (!VALID[key](stored)) {
      throw new Error(
        isModel
          ? `Modelo sem versão: "${value}". Use o nome com a versão, como Opus 5.6, ou o id completo.`
          : `Valor inválido no modo de trabalho: ${key}.`
      )
    }
    return [[key, stored]]
  })
  return entries.length ? JSON.stringify(Object.fromEntries(entries)) : null
}

export function mergeWorkMode(
  raw: string | null | undefined,
  change: WorkModeChange | null
): WorkModePatch | null {
  if (change === null) return null
  return parseWorkMode(serializeWorkMode({ ...parseWorkMode(raw), ...change }))
}

export interface WorkModeOwner {
  work_mode?: string | null
  parent_work_mode?: string | null
  project_work_mode?: string | null
}

export function resolveWorkMode(owner: WorkModeOwner): ResolvedWorkMode {
  const chain: [WorkModeSource, WorkModePatch][] = [
    ['own', parseWorkMode(owner.work_mode)],
    ['parent', parseWorkMode(owner.parent_work_mode)],
    ['project', parseWorkMode(owner.project_work_mode)],
    ['default', WORK_MODE_DEFAULTS]
  ]
  return Object.fromEntries(
    KEYS.map((key) => {
      const [source, patch] = chain.find(([, values]) => values[key] !== undefined)!
      return [key, { value: patch[key], source }]
    })
  ) as ResolvedWorkMode
}
