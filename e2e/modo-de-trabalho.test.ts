import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { tempDir } from './fixtures'
import { e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, codeMode } = app

const agent = (name: string): string => join(app.home, '.claude', 'agents', name)

it('o modo de trabalho herda do projeto, chega ao agente e cria o agente do modelo', async () => {
  mkdirSync(join(app.home, '.claude', 'agents'), { recursive: true })
  writeFileSync(agent('pamis-meu.md'), 'do usuário')

  const project = (
    await mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Modo',
      fields: { work_mode: { method: 'tdd', model: 'Opus 5.6' } }
    })
  ).created as Json
  expect(JSON.parse(project.work_mode)).toEqual({ method: 'tdd', model: 'claude-opus-5-6' })
  expect(readFileSync(agent('pamis-opus-5-6.md'), 'utf8')).toContain('model: claude-opus-5-6')

  const id = (
    await mcp('create_task', {
      name: 'Com modo',
      project: 'Modo',
      work_mode: { subagents: true, max_subagents: 2 },
      subtasks: [{ name: 'Outra versão', work_mode: { model: 'Opus 5.5' } }, { name: 'Herda' }]
    })
  ).created as number

  const started = await mcp('work_session', { action: 'start', task_id: id })
  expect(started.work_mode.settings).toEqual({
    subagents: { value: true, source: 'own' },
    max_subagents: { value: 2, source: 'own' },
    method: { value: 'tdd', source: 'project' },
    model: { value: 'claude-opus-5-6', source: 'project' }
  })
  expect(started.work_mode.subtask_models).toMatchObject([
    { model: 'claude-opus-5-5', agent: 'pamis-opus-5-5' }
  ])
  expect(existsSync(agent('pamis-opus-5-5.md'))).toBe(true)

  const summary = started.work_mode_summary as string
  expect(Object.keys(started)[0]).toBe('work_mode_summary')
  expect(summary).toMatch(/^Modelo: Opus 5\.6\..*pamis-opus-5-6.*No máximo 2 subagentes/)
  expect(started.work_mode.instructions[0]).toMatch(/^Modelo: Opus 5\.6/)
  const full = await mcp('get_task', { id })
  expect(Object.keys(full)[0]).toBe('work_mode_summary')
  expect(full.work_mode_summary).toBe(summary)
  const { capsule } = await mcp('task_capsule', { task_id: id })
  expect(capsule.split('\n')[1]).toBe(`Modo de trabalho: ${summary}`)
  const inProgress = (await mcp('briefing', {})).executando.items as Json[]
  expect(inProgress.find((item) => item.id === id)?.work_mode_summary).toMatch(
    /^Modelo: Opus 5\.6.*No máximo 2 subagentes/
  )

  await mcp('update_task', { id, work_mode: { subagents: null, max_subagents: null } })
  const read = await mcp('get_task', { id })
  expect(Object.keys(read.reading.work_mode.settings)).toEqual(['method', 'model'])

  const sub = started.work_mode.subtask_models[0].id as number
  await mcp('update_task', { id: sub, work_mode: null })
  expect(existsSync(agent('pamis-opus-5-5.md'))).toBe(false)
  expect(existsSync(agent('pamis-opus-5-6.md'))).toBe(true)
  expect(readFileSync(agent('pamis-meu.md'), 'utf8')).toBe('do usuário')
})

it('o início da sessão do Claude Code diz o modelo, o agente e o limite de cada task', async () => {
  const dir = tempDir()
  await mcp('manage_structure', {
    entity: 'project',
    action: 'create',
    name: 'Com pasta',
    fields: {
      working_dir: dir,
      work_mode: { model: 'Fable 5.2', subagents: true, max_subagents: 2 }
    }
  })
  const id = (await mcp('create_task', { name: 'Análise', project: 'Com pasta' })).created as number
  const started = await mcp('work_session', { action: 'start', task_id: id, timer: false })

  const { stdout } = app.hook({
    hook_event_name: 'SessionStart',
    source: 'startup',
    session_id: 'sessao-modo',
    cwd: dir
  })
  const text = JSON.parse(stdout).hookSpecificOutput.additionalContext as string
  expect(started.work_mode_summary).toMatch(/^Modelo: Fable 5\.2.*pamis-fable-5-2.*No máximo 2/)
  expect(text).toContain(`- #${id} Análise (executando)\n  ${started.work_mode_summary}\n`)
})

it('o Portal chega ao agente e grava os agentes de leitura e escrita só enquanto está em uso', async () => {
  const id = (
    await mcp('create_task', { name: 'Com Portal', work_mode: { portal: true, method: 'sdd' } })
  ).created as number
  expect(readFileSync(agent('pamis-leitor.md'), 'utf8')).toContain('model: claude-haiku-5-5')
  expect(existsSync(agent('pamis-escritor.md'))).toBe(true)
  const started = await mcp('work_session', { action: 'start', task_id: id })
  expect(started.work_mode.settings).toEqual({
    portal: { value: true, source: 'own' },
    method: { value: 'sdd', source: 'own' }
  })
  expect(started.work_mode.instructions.join(' ')).toContain('pamis-leitor')

  await mcp('update_task', { id, work_mode: { portal: null } })
  expect(existsSync(agent('pamis-leitor.md'))).toBe(false)
  expect(existsSync(agent('pamis-escritor.md'))).toBe(false)
})

it('os modelos de planejamento e de implementação da task pai chegam à subtarefa', async () => {
  const parent = (
    await mcp('create_task', {
      name: 'Épico',
      work_mode: { model: 'Opus 5.6' },
      subtasks: [{ name: 'Parte' }]
    })
  ).created as number
  await mcp('update_task', { id: parent, work_mode: { plan_model: 'Fable 5.2' } })
  expect(existsSync(agent('pamis-fable-5-2.md'))).toBe(true)
  expect(existsSync(agent('pamis-opus-5-6.md'))).toBe(true)

  const { subtasks } = await mcp('get_task', { id: parent })
  const started = await mcp('work_session', { action: 'start', task_id: subtasks[0].id })
  expect(started.work_mode.settings).toEqual({
    plan_model: { value: 'claude-fable-5-2', source: 'parent' },
    model: { value: 'claude-opus-5-6', source: 'parent' }
  })
  expect(started.work_mode.instructions.slice(0, 2)).toEqual([
    expect.stringMatching(/^Planejamento em Fable 5\.2 .*pamis-fable-5-2/),
    expect.stringMatching(/^Implementação em Opus 5\.6 .*pamis-opus-5-6/)
  ])
  expect(started.work_mode_summary).toMatch(
    /^Planejamento em Fable 5\.2.*Implementação em Opus 5\.6/
  )
})

it('recusa apelido de modelo e não acrescenta nada à task sem modo', async () => {
  const id = (await mcp('create_task', { name: 'Sem modo' })).created as number
  const bad = {
    entity: 'project',
    action: 'create',
    name: 'X',
    fields: { work_mode: { model: 'opus' } }
  }
  expect((await fail('manage_structure', bad)).code).toBe('validation')
  const started = await mcp('work_session', { action: 'start', task_id: id })
  expect(started).not.toHaveProperty('work_mode')
  expect(started).not.toHaveProperty('work_mode_summary')
})

it('no trabalho paralelo, diz o que está livre e a sessão seguinte volta ao worktree', async () => {
  const id = (
    await mcp('create_task', {
      name: 'Épico paralelo',
      work_mode: { parallel: true },
      subtasks: [{ name: 'Primeira' }, { name: 'Segunda' }, { name: 'Terceira' }]
    })
  ).created as number
  const [first, second, third] = ((await mcp('get_task', { id })).subtasks as Json[]).map(
    (subtask) => subtask.id as number
  )
  await mcp('task_dependencies', { action: 'add', task_id: third, depends_on_id: first })

  const queue = {
    free: [{ id: first }, { id: second }],
    waiting: [{ id: third, waits_for: [first] }]
  }
  const epic = await mcp('work_session', { action: 'start', task_id: id })
  expect(epic.work_mode.parallel_subtasks).toMatchObject(queue)
  const started = await mcp('work_session', { action: 'start', task_id: first })
  expect(started.work_mode.parallel_subtasks).toMatchObject(queue)
  expect(started.work_mode.instructions.join()).toContain(`.claude/worktrees/${first}-primeira`)

  const worktree_dir = join(app.home, 'wt', 'primeira')
  await mcp('update_task', { id: first, worktree_dir, git_branch: 'feature/primeira' })
  expect((await fail('update_task', { id: first, worktree_dir: '/etc' })).code).toBe(
    'invalid_params'
  )
  const back = await mcp('work_session', { action: 'start', directory: worktree_dir })
  expect(back).toMatchObject({ task: { id: first }, worktree_dir, git_branch: 'feature/primeira' })
  expect(back.work_mode.instructions.join()).toContain(`já tem worktree em ${worktree_dir}`)

  await mcp('update_task', { id: first, worktree_dir: null })
  await mcp('work_session', { action: 'finish', task_id: first, summary: 'Integrada' })
  const next = await mcp('work_session', { action: 'start', task_id: id })
  expect(next).not.toHaveProperty('worktree_dir')
  expect(next.work_mode.parallel_subtasks).toMatchObject({
    free: [{ id: second }, { id: third }],
    waiting: []
  })
})

it('o guia de trabalho paralelo abre pela rota clássica e pelo modo código', async () => {
  const { guide } = await mcp('parallel_guide', {})
  expect(guide).toContain('git worktree add')
  const code = 'return (await pamis.parallel_guide()).guide'
  const result = await codeMode('tools/call', { name: 'execute', arguments: { code } })
  expect(JSON.parse(result.content[0].text).result).toBe(guide)
})

it('a cápsula pede a leitura completa só na primeira vez e avisa das notas que mudaram', async () => {
  const id = (await mcp('create_task', { name: 'Com cápsula', subtasks: [{ name: 'Parte' }] }))
    .created as number
  const args = { task_id: id, session_id: 'sessao-capsula' }
  const before = await mcp('get_task', { id })

  const first = await mcp('task_capsule', args)
  expect(first.read_first).toEqual([
    `work_session action=start task_id=${id} session_id=sessao-capsula`
  ])
  expect((await mcp('get_task', { id })).task).toEqual(before.task)

  await mcp('work_session', { action: 'start', ...args, timer: false })
  await mcp('task_history', { action: 'add', task_id: id, summary: 'Meio', remaining: 'Testar' })
  const reread = await mcp('task_capsule', args)
  expect(reread).toMatchObject({ task_id: id, read_first: [] })
  expect(reread.capsule).toMatch(/## Falta\nTestar[^]*## Estado[^]*Meio[^]*Parte/)

  await mcp('write_notes', { task_id: id, markdown: '## Decisões\n\nUsar SQLite.' })
  const code = `return await pamis.task_capsule(${JSON.stringify(args)})`
  const result = await codeMode('tools/call', { name: 'execute', arguments: { code } })
  const changed = JSON.parse(result.content[0].text).result
  expect(changed.read_first).toEqual([`read_notes task_id=${id}`])
  expect(changed.capsule).toContain('Usar SQLite.')
  expect((await mcp('task_capsule', { task_id: id })).read_first).toEqual([])
  expect((await fail('task_capsule', { task_id: 999999 })).code).toBe('not_found')
})
