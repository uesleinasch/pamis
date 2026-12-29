import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { api, asking, linear, ofAgent, tempDir } from './fixtures'
import { e2eApp, until, type FakeCall, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, calls, call, waitRun, question, answer } = app
const wf = api(mcp, fail)

const repo = realpathSync(tempDir('pamis-e2e-repo-'))
const git = (...args: string[]): string =>
  execFileSync(
    'git',
    ['-C', repo, '-c', 'user.name=E2E', '-c', 'user.email=e2e@example.invalid', ...args],
    { encoding: 'utf8' }
  )

const task = async (name: string, work_mode: Json): Promise<number> =>
  (await mcp('create_task', { name, working_dir: repo, work_mode })).created
const runFor = async (workflow_id: number, task_id: number): Promise<number> => {
  const args = { workflow_id, task_id }
  const first = await call('run_workflow', args)
  if (!first.isError) return first.body.run_id
  expect(first.body.code).toBe('needs_confirmation')
  return (await mcp('run_workflow', { ...args, confirm_token: first.body.confirm_token })).run_id
}
const callOf = (runId: number): Promise<FakeCall> =>
  until(`o processo da execução #${runId}`, async () => calls().find((c) => c.run === runId))
const modelOf = (c: FakeCall): string | null =>
  c.args.includes('--model') ? c.args[c.args.indexOf('--model') + 1] : null

beforeAll(() => {
  git('init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'original')
  git('add', '.')
  git('commit', '-q', '--no-verify', '-m', 'inicio')
})
afterEach(() => wf.cancelAll())
afterAll(() => rmSync(repo, { recursive: true, force: true }))

it('duas tasks em paralelo no mesmo repositório rodam cada uma no próprio worktree', async () => {
  const mode = { parallel: true, subagents: true, max_subagents: 2, model: 'Opus 5.6' }
  const [t1, t2] = [await task('Peça um', mode), await task('Peça dois', mode)]
  const [w1, w2] = [
    await wf.write('Paralelo 1', linear('DORMIR'), { default_model: 'Haiku 5.5' }),
    await wf.write('Paralelo 2', linear('DORMIR'))
  ]
  const [r1, r2] = [await runFor(w1, t1), await runFor(w2, t2)]
  const [c1, c2] = [await callOf(r1), await callOf(r2)]
  const [d1, d2] = [t1, t2].map((id, i) =>
    join(repo, '.claude', 'worktrees', `${id}-peca-${['um', 'dois'][i]}`)
  )

  expect([c1.cwd, c2.cwd]).toEqual([d1, d2])
  for (const c of [c1, c2]) {
    expect(modelOf(c)).toBe('claude-opus-5-6')
    expect(c.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS).toBe('2')
  }
  writeFileSync(join(d1, 'a.txt'), 'mudado na primeira')
  expect(execFileSync('git', ['-C', d2, 'status', '--porcelain'], { encoding: 'utf8' })).toBe('')
  expect(git('status', '--porcelain')).toBe('')

  const row = (id: number): Json =>
    app.query('SELECT worktree_dir, git_branch FROM tasks WHERE id = ?', [id])[0]
  expect(row(t1)).toEqual({ worktree_dir: d1, git_branch: `feature/${t1}-peca-um` })
  expect(row(t2)).toEqual({ worktree_dir: d2, git_branch: `feature/${t2}-peca-dois` })

  await wf.cancelAll()
  expect(existsSync(join(d1, 'a.txt'))).toBe(true)
  const again = await callOf(await runFor(w1, t1))
  expect(again.cwd).toBe(d1)
})

it('a retomada volta para o worktree, mesmo com o app reaberto', async () => {
  const id = await task('Com pergunta', { parallel: true })
  const run = await runFor(await wf.write('Paralelo com pergunta', asking('eco')), id)
  await waitRun(run, 'aguardando')
  await app.restart()
  await answer((await question(run)).id, 'sim')
  await waitRun(run, 'ok')
  expect((await callOf(run)).cwd).toBe(join(repo, '.claude', 'worktrees', `${id}-com-pergunta`))
})

it('sem o trabalho paralelo, a execução fica na pasta da task', async () => {
  const id = await task('Sem paralelo', {})
  const c = await callOf(await runFor(await wf.write('Sem paralelo', linear('eco')), id))
  expect(c.cwd).toBe(repo)
  expect(c.env.CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS).toBeUndefined()
})

it('recusa apelido novo em agente, time, workflow e nó', async () => {
  const tries: [string, Json][] = [
    ['manage_agents', { kind: 'agent', action: 'create', fields: { name: 'X', model: 'opus' } }],
    [
      'manage_teams',
      { entity: 'team', action: 'create', fields: { name: 'X', default_model: 'opus' } }
    ],
    ['write_workflow', { name: 'X', graph: linear('eco'), default_model: 'opus' }],
    [
      'write_workflow',
      { name: 'X', graph: ofAgent(await wf.agent('Nó'), 'eco', { model: 'opus' }) }
    ]
  ]
  for (const [name, args] of tries) {
    expect(JSON.stringify(await fail(name, args))).toContain('com a versão')
  }
  const id = await wf.agent('Exato', { model: 'Opus 5.6' })
  expect(app.query('SELECT model FROM agents WHERE id = ?', [id])).toEqual([
    { model: 'claude-opus-5-6' }
  ])
})

it('apelido já gravado segue rodando e deixa editar os outros campos', async () => {
  const id = await wf.agent('Antigo')
  const workflow = await wf.write('Do antigo', ofAgent(id, 'eco'))
  await app.stop()
  app.sql(`UPDATE agents SET model = 'opus' WHERE id = ${id}`)
  await app.start()

  const update = { kind: 'agent', action: 'update', id }
  await mcp('manage_agents', { ...update, fields: { description: 'Nova', model: 'opus' } })
  expect(app.query('SELECT description, model FROM agents WHERE id = ?', [id])).toEqual([
    { description: 'Nova', model: 'opus' }
  ])
  expect(modelOf(await callOf(await wf.run(workflow)))).toBe('opus')
  expect(
    JSON.stringify(await fail('manage_agents', { ...update, fields: { model: 'sonnet' } }))
  ).toContain('com a versão')
})
