import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createConfirmStore } from '../confirmGuard'
import { createMcpServer } from '../server'
import {
  type ApiTool,
  apiIndex,
  groupOf,
  jsonSchemaToTs,
  searchApi,
  toolDeclaration
} from './apiTypes'
import { type Bridge, openBridge } from './bridge'
import { LIMITS, TRUNCATION_MARK } from './limits'

describe('jsonSchemaToTs', () => {
  it('converte os tipos simples', () => {
    expect(jsonSchemaToTs({ type: 'string' })).toBe('string')
    expect(jsonSchemaToTs({ type: 'integer' })).toBe('number')
    expect(jsonSchemaToTs({ type: 'number' })).toBe('number')
    expect(jsonSchemaToTs({ type: 'boolean' })).toBe('boolean')
    expect(jsonSchemaToTs({ type: 'null' })).toBe('null')
    expect(jsonSchemaToTs({ type: ['string', 'null'] })).toBe('string | null')
  })

  it('converte enum, const e uniões', () => {
    expect(jsonSchemaToTs({ type: 'string', enum: ['a', 'b'] })).toBe('"a" | "b"')
    expect(jsonSchemaToTs({ type: 'string', const: 'regra' })).toBe('"regra"')
    expect(jsonSchemaToTs({ anyOf: [{ type: 'string' }, { type: 'null' }] })).toBe('string | null')
    expect(jsonSchemaToTs({ oneOf: [{ const: 1 }, { const: 2 }, { const: 1 }] })).toBe('1 | 2')
    expect(jsonSchemaToTs({ anyOf: [{ type: 'string' }, {}] })).toBe('unknown')
  })

  it('converte arrays', () => {
    expect(jsonSchemaToTs({ type: 'array', items: { type: 'integer' } })).toBe('number[]')
    expect(jsonSchemaToTs({ type: 'array' })).toBe('unknown[]')
    expect(
      jsonSchemaToTs({ type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'number' }] } })
    ).toBe('Array<string | number>')
  })

  it('converte objetos com opcionais, descrição e chave fora do padrão', () => {
    const schema = {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Id da task.' },
        'data-x': { type: 'string' },
        due: { anyOf: [{ type: 'string', description: 'Data.' }, { type: 'null' }] }
      },
      required: ['id']
    }
    expect(jsonSchemaToTs(schema)).toBe(
      [
        '{',
        '  /** Id da task. */',
        '  id: number',
        '  "data-x"?: string',
        '  /** Data. */',
        '  due?: string | null',
        '}'
      ].join('\n')
    )
  })

  it('converte additionalProperties em Record ou assinatura de índice', () => {
    expect(jsonSchemaToTs({ type: 'object', additionalProperties: {} })).toBe(
      'Record<string, unknown>'
    )
    expect(jsonSchemaToTs({ type: 'object', additionalProperties: { type: 'number' } })).toBe(
      'Record<string, number>'
    )
    expect(jsonSchemaToTs({ type: 'object', additionalProperties: false })).toBe(
      'Record<string, never>'
    )
    expect(
      jsonSchemaToTs({
        type: 'object',
        properties: { a: { type: 'string' } },
        additionalProperties: {}
      })
    ).toBe('{\n  a?: string\n  [key: string]: unknown\n}')
  })

  it('indenta objetos aninhados e nunca falha no que não conhece', () => {
    const nested = {
      type: 'object',
      properties: { o: { type: 'object', properties: { x: { type: 'string' } }, required: ['x'] } }
    }
    expect(jsonSchemaToTs(nested)).toBe('{\n  o?: {\n    x: string\n  }\n}')
    expect(jsonSchemaToTs({ $ref: '#/x' })).toBe('unknown')
    expect(jsonSchemaToTs(null)).toBe('unknown')
    expect(jsonSchemaToTs({ type: 'esquisito' })).toBe('unknown')
  })
})

describe('toolDeclaration', () => {
  it('gera método com args obrigatório, comentário e retorno Promise<unknown>', () => {
    const tool: ApiTool = {
      name: 'get_task',
      description: 'Traz uma task.\nSegunda linha com */ dentro.',
      inputSchema: { type: 'object', properties: { id: { type: 'integer' } }, required: ['id'] }
    }
    expect(toolDeclaration(tool)).toBe(
      [
        '/**',
        ' * Traz uma task.',
        ' * Segunda linha com *\\/ dentro.',
        ' */',
        'get_task(args: {',
        '  id: number',
        '}): Promise<unknown>'
      ].join('\n')
    )
  })

  it('deixa args opcional sem campo obrigatório e omite sem campos', () => {
    const optional = toolDeclaration({
      name: 'agenda',
      inputSchema: { type: 'object', properties: { from: { type: 'string' } } }
    })
    expect(optional).toContain('agenda(args?: {')
    expect(
      toolDeclaration({
        name: 'server_info',
        title: 'Info',
        inputSchema: { type: 'object', properties: {} }
      })
    ).toBe('/** Info */\nserver_info(): Promise<unknown>')
    expect(toolDeclaration({ name: 'x' })).toBe('x(): Promise<unknown>')
  })
})

const fixtures: ApiTool[] = [
  { name: 'get_task', title: 'Detalhe de uma task', description: 'Traz a task.' },
  {
    name: 'weekly_review',
    title: 'Revisão semanal',
    description: 'Faz a revisão.',
    inputSchema: { type: 'object', properties: { semana: { type: 'string' } } }
  },
  { name: 'nova_tool', title: 'Sem grupo' }
]

describe('apiIndex e searchApi', () => {
  it('agrupa o índice e manda o desconhecido para Outras', () => {
    expect(apiIndex(fixtures)).toBe(
      '## Tarefas\nget_task — Detalhe de uma task (leitura)\n\n## Planejamento\nweekly_review — Revisão semanal (leitura com action status, list, past_week; escrita no resto)\n\n## Outras\nnova_tool — Sem grupo (escrita)'
    )
    expect(searchApi(fixtures, {})).toBe(apiIndex(fixtures))
  })

  it('busca sem acento e em minúsculas, inclusive pelo nome do parâmetro', () => {
    expect(searchApi(fixtures, { query: 'REVISAO' })).toContain('weekly_review(args?:')
    expect(searchApi(fixtures, { query: 'semana' })).toContain('weekly_review')
    expect(searchApi(fixtures, { query: 'xyz' })).toMatch(/^Nada encontrado/)
  })

  it('devolve as declarações pedidas por nome, avisando as que não existem', () => {
    const text = searchApi(fixtures, { names: ['get_task', 'sumiu'] })
    expect(text).toBe(
      '// leitura\n/** Traz a task. */\nget_task(): Promise<unknown>\n\n// sumiu: não existe'
    )
  })

  it('limita a 8 resultados e ao teto de caracteres', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({
      name: `tool_${i}`,
      description: `alvo ${'x'.repeat(5000)}`
    }))
    const text = searchApi(many, { query: 'alvo' })
    expect(text.length).toBeLessThanOrEqual(LIMITS.maxResultChars + 100)
    expect(text).toContain(TRUNCATION_MARK)
    expect(
      searchApi(
        many.map((t) => ({ name: t.name, description: 'alvo' })),
        { query: 'alvo' }
      ).match(/\(\)/g)
    ).toHaveLength(8)
  })
})

describe('tools reais', () => {
  let bridge: Bridge
  let classic: string[]

  beforeAll(async () => {
    const caller = { kind: 'user' } as const
    bridge = await openBridge({ bulkThreshold: 5, confirmStore: createConfirmStore(), caller })
    const server = createMcpServer(5, createConfirmStore(), caller)
    const client = new Client({ name: 'classico', version: '1' })
    const [a, b] = InMemoryTransport.createLinkedPair()
    await server.connect(a)
    await client.connect(b)
    classic = (await client.listTools()).tools.map((tool) => tool.name)
    await client.close()
  })

  afterAll(() => bridge.close())

  it('tem um método em pamis para cada tool do tools/list clássico do usuário', () => {
    expect(Object.keys(bridge.api).sort()).toEqual([...classic].sort())
    expect(classic).toHaveLength(46)
    for (const onlyStep of ['my_team', 'delegate_to_member', 'ask_user', 'ask_permission']) {
      expect(classic).not.toContain(onlyStep)
    }
  })

  it('gera declaração de todas sem unknown no primeiro nível e todas num grupo', () => {
    const gaps: string[] = []
    for (const tool of bridge.tools) {
      const schema = tool.inputSchema as { properties?: Record<string, unknown> }
      for (const [name, property] of Object.entries(schema.properties ?? {})) {
        if (jsonSchemaToTs(property) === 'unknown') gaps.push(`${tool.name}.${name}`)
      }
      expect(toolDeclaration(tool)).toMatch(
        new RegExp(`^${tool.name}\\(.*\\): Promise<unknown>$`, 'ms')
      )
      expect(groupOf(tool.name), tool.name).not.toBe('Outras')
    }
    expect(gaps).toEqual([])
  })

  it('mantém o índice estável', () => {
    expect(apiIndex(bridge.tools)).toMatchSnapshot()
  })
})
