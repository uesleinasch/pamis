import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { IPC_ARGS, parseIpcArgs } from './ipcSchemas'

const source = (file: string): string => readFileSync(join(__dirname, '..', file), 'utf8')

function topLevelArgs(list: string): number {
  if (!list.trim()) return 0
  let depth = 0
  let count = 1
  for (const char of list) {
    if ('([{'.includes(char)) depth++
    else if (')]}'.includes(char)) depth--
    else if (char === ',' && depth === 0) count++
  }
  return list.trim().endsWith(',') ? count - 1 : count
}

const ok = (channel: string, ...args: unknown[]): void =>
  expect(() => parseIpcArgs(channel, args), `${channel} ${JSON.stringify(args)}`).not.toThrow()
const refused = (channel: string, ...args: unknown[]): void =>
  expect(() => parseIpcArgs(channel, args), `${channel} ${JSON.stringify(args)}`).toThrow(
    `Dados inválidos em ${channel}`
  )

describe('[APP-23] validação na fronteira IPC', () => {
  const registered = [...source('main/index.ts').matchAll(/\bhandle\(\s*'([^']+)'/g)].map(
    (match) => match[1]
  )

  it('todo canal de index.ts tem schema, e todo schema tem canal', () => {
    expect(registered.length).toBeGreaterThan(150)
    expect(registered.filter((channel) => !IPC_ARGS[channel])).toEqual([])
    expect(Object.keys(IPC_ARGS).filter((channel) => !registered.includes(channel))).toEqual([])
  })

  it('o preload nunca manda mais argumentos do que o schema aceita', () => {
    const calls = [
      ...source('preload/index.ts').matchAll(
        /ipcRenderer\.invoke\(\s*'([^']+)'((?:[^()]|\([^()]*\))*)\)/g
      )
    ]
    expect(calls.length).toBeGreaterThan(150)
    const tooMany = calls
      .filter(([, channel]) => IPC_ARGS[channel])
      .filter(([, channel, rest]) => {
        const sent = topLevelArgs(rest.replace(/^\s*,/, ''))
        return sent > IPC_ARGS[channel].def.items.length
      })
      .map(([call]) => call)
    expect(tooMany).toEqual([])
  })

  it('canal sem schema é recusado', () => {
    expect(() => parseIpcArgs('task:inventado', [])).toThrow('Canal sem validação')
  })

  it('a janela não escolhe a origem de um fato da memória', () => {
    const draft = { text: 'Datas em UTC', project_id: null }
    ok('memory:create', draft, undefined)
    ok('memory:accept', 3, { edit: { text: 'Outro' }, distinct: true })
    refused('memory:create', { ...draft, source: 'comprovado' }, undefined)
    refused('memory:create', { text: 'Sem projeto' }, undefined)
    refused('memory:update', 3, { kind: 'outro' })
  })

  it('tempo negativo, NaN ou texto não chega ao banco', () => {
    for (const seconds of [-5, Number.NaN, Infinity, '60', null]) {
      refused('task:setTotalTime', 1, seconds)
    }
    refused('task:addManualTime', 1, 0)
    ok('task:setTotalTime', 1, 0)
    ok('task:addManualTime', 1, 90)
  })

  it('ids precisam ser inteiros positivos', () => {
    for (const bad of [0, -1, 1.5, '1', null, undefined]) refused('task:delete', bad)
    refused('task:bulkDelete', [1, 'x'])
    refused('jira:saveBoards', ['1'])
    refused('task:get', 1, 2)
  })

  it('status, categoria e enums fora da lista são recusados', () => {
    refused('task:updateStatus', 1, 'feito')
    refused('task:update', 1, { category: 'alta' })
    refused('task:bulkUpdateStatus', [1], 'executando ')
    refused('mcp:setCodeModePermission', 'sempre')
    refused('goal:create', { name: 'Meta', horizon: 6 })
    refused('jira:saveMapping', { 'To Do': 'pronto' })
  })

  it('objetos de escrita exigem os campos obrigatórios', () => {
    refused('task:create', {})
    refused('task:create', { name: '   ' })
    refused('area:create', { description: 'sem nome' })
    refused('milestone:create', { project_id: 1, name: 'Início' })
    refused('notion:saveConfig', { apiKey: 'x' })
  })

  it('payloads reais do renderer passam, com campos extras preservados', () => {
    ok('task:create', { name: 'Escrever relatório', tagNames: ['x'], project_id: 3, foo: 1 })
    ok('task:update', 4, { status: 'executando', due_date: null, project_id: null }, undefined)
    ok('task:update', 4, { project_id: 2 }, { confirmDir: true })
    ok('task:list')
    ok('task:list', undefined)
    ok('task:list', { status: 'all', projectId: 'none', sort: 'updated', limit: 50, offset: 0 })
    ok('drawing:save', 1, '{}', new Uint8Array([1, 2]))
    ok('drawing:save', 1, null, null)
    ok('notes:saveImage', { kind: 'page', id: 2 }, new Uint8Array(1), 'a.png', 'image/png')
    ok('timeBlock:update', 3, { start_time: '09:00' })
    ok('stats:period', { start: '2026-12-01', end: '2026-12-08', projectId: null })
    ok('gcal:connect')
    ok('drive:send', { kind: 'page', id: 2 })
    refused('drive:send', { kind: 'notebook', id: 2 })
    refused('drive:status', { kind: 'task', id: 0 })
    refused('drive:unlink', { kind: 'page', id: 2 })
    ok('notion:saveConfig', { apiKey: 'secret', autoSync: true, databaseId: 'db' })
    ok('jira:updateField', 1, 'labels', ['a', 'b'])
    ok('jira:updateField', 1, 'duedate', null)
    ok('goal:update', 2, { horizon: 4, area_id: null, done: true })
    ok('float:updateTimer', [{ taskId: 1, taskName: 'A', category: 'normal', seconds: 12 }])
  })

  it.each(['task:update', 'project:update'])(
    'confere as ferramentas recomendadas em %s',
    (channel) => {
      const send = (recommended_tools: unknown): unknown => ({ recommended_tools })
      ok(channel, 1, send(null))
      ok(channel, 1, send([{ id: 'skill:plugin:tdd', priority: 'alta', global: true, off: false }]))
      refused(channel, 1, send([{ id: 'tema:escuro', priority: 'alta' }]))
      refused(channel, 1, send([{ id: 'skill:', priority: 'alta' }]))
      refused(channel, 1, send([{ id: 'skill:tdd', priority: 'urgente' }]))
      refused(channel, 1, send([{ id: 'skill:tdd', priority: 'alta', token: 'x' }]))
      refused(channel, 1, send({}))
    }
  )
})
