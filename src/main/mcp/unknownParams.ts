import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { fail } from './reply'

// Quem chama ask_permission é o próprio Claude Code: um campo novo dele não pode negar a permissão.
const OPEN_TOOLS = ['ask_permission']

// Campos que a leitura devolve e a escrita calcula: ler a lista e mandar de volta precisa valer.
const ECHOED: Record<string, string[]> = {
  files: ['version'],
  entries: ['id', 'team_id', 'workflow_name', 'position']
}

interface Unknown {
  names: string[]
  accepted: string[]
  path: string
}

const { $ZodArray, $ZodNever, $ZodNullable, $ZodObject, $ZodOptional } = z.core

function findUnknown(schema: unknown, value: unknown, path = ''): Unknown | null {
  if (value === undefined || value === null) return null
  if (schema instanceof $ZodOptional || schema instanceof $ZodNullable) {
    return findUnknown(schema._zod.def.innerType, value, path)
  }
  if (schema instanceof $ZodArray) {
    if (!Array.isArray(value)) return null
    for (const [index, item] of value.entries()) {
      const found = findUnknown(schema._zod.def.element, item, `${path}[${index}]`)
      if (found) return found
    }
    return null
  }
  if (!(schema instanceof $ZodObject) || typeof value !== 'object' || Array.isArray(value)) {
    return null
  }
  const { shape, catchall } = schema._zod.def
  const entries = Object.entries(value).filter(([, item]) => item !== undefined)
  const echoed = ECHOED[path.replace(/\[\d+\]$/, '')] ?? []
  const names = entries
    .map(([name]) => name)
    .filter((name) => !Object.hasOwn(shape, name) && !echoed.includes(name))
  if (names.length > 0 && (!catchall || catchall instanceof $ZodNever)) {
    return { names, accepted: Object.keys(shape), path }
  }
  for (const [name, item] of entries) {
    const found = findUnknown(shape[name], item, path ? `${path}.${name}` : name)
    if (found) return found
  }
  return null
}

const wordsOf = (name: string): string[] =>
  name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split('_')

export function similarParam(name: string, accepted: string[]): string | undefined {
  const words = wordsOf(name)
  const joined = words.join('')
  const contains = (all: string[], part: string[]): boolean => part.every((w) => all.includes(w))
  return (
    accepted.find((known) => wordsOf(known).join('') === joined) ??
    accepted.find((known) => `${known}_id` === name) ??
    (name.endsWith('_id') && accepted.includes('id') ? 'id' : undefined) ??
    accepted.find((known) => {
      const knownWords = wordsOf(known)
      return contains(knownWords, words) || contains(words, knownWords)
    })
  )
}

export function unknownParamMessage(tool: string, schema: unknown, args: unknown): string | null {
  if (OPEN_TOOLS.includes(tool)) return null
  const found = findUnknown(schema ?? z.object({}), args)
  if (!found) return null
  const names = found.names.map((name) => {
    const similar = similarParam(name, found.accepted)
    return similar ? `${name} (quis dizer ${similar}?)` : name
  })
  const where = found.path ? `${tool}, dentro de ${found.path}` : tool
  const accepted = found.accepted.length ? found.accepted.join(', ') : 'nenhum'
  return `Parâmetro desconhecido em ${where}: ${names.join(', ')}. Aceitos: ${accepted}.`
}

type Validate = (tool: { inputSchema?: unknown }, args: unknown, name: string) => Promise<unknown>

export function refuseUnknownParams(server: McpServer): void {
  // O SDK descarta a chave desconhecida antes do handler e não tem ponto público antes disso.
  const target = server as unknown as { validateToolInput: Validate }
  const validate = target.validateToolInput.bind(server)
  target.validateToolInput = async (tool, args, name) => {
    const message = unknownParamMessage(name, tool.inputSchema, args)
    if (message) {
      const [reply] = fail('validation', message).content
      throw new Error(reply.type === 'text' ? reply.text : message)
    }
    return validate(tool, args, name)
  }
}
