import { afterEach, describe, expect, it } from 'vitest'
import { api as workflowApi, confirmed, linear, tempDir, toolReplies } from './fixtures'
import { until, type Json } from './harness'
import { inspectedApp } from './inspector'

const app = inspectedApp()
const { mcp, fail, api, calls, getRun, query } = app
const wf = workflowApi(mcp, fail)
const BY_NAME = linear('{{task.nome}}')
const WAIT = 40_000

let seq = 0

async function newProject(fields: Json = {}): Promise<{ id: number; name: string }> {
  const name = `Projeto pelo MCP ${++seq}`
  await mcp('manage_structure', { entity: 'project', action: 'create', name })
  const [{ id }] = query('SELECT id FROM projects WHERE name = ?', [name])
  if (Object.keys(fields).length) await api(`updateProject(${id}, ${JSON.stringify(fields)})`)
  return { id, name }
}
const newTask = async (project: string, name: string): Promise<number> =>
  (await mcp('create_task', { name, project, status: 'proximas' })).created
const delivery = (args: Json): Promise<Json> => mcp('project_delivery', args)
const waitStatus = (project: string, status: string): Promise<Json> =>
  until(
    `a entrega de ${project} ficar ${status}`,
    async () => {
      const current = await delivery({ action: 'get', project })
      if (current.status === status) return current
      throw new Error(`Última leitura: ${JSON.stringify(current)}`)
    },
    WAIT
  )
const results = (d: Json): [number, string][] =>
  (d.tasks as Json[]).map((t) => [t.task_id, t.result])

afterEach(async () => {
  const open = await delivery({ action: 'list', open: true, limit: 100 })
  for (const d of open.deliveries as Json[]) {
    await delivery({ action: 'stop', project: d.project_id })
  }
  await wf.cancelAll()
})

describe('Entrega de projeto pelo MCP', () => {
  it('E2E-ENT-MCP-01 prévia, início, acompanhamento, pausa, retomada e uma entrega aberta por projeto', async () => {
    const project = await newProject()
    const name = `Fazer pelo MCP ${++seq}`
    await wf.write(name, BY_NAME)
    const lenta = await newTask(project.name, 'DORMIR 3')
    const depois = await newTask(project.name, 'Depois da pausa')

    const preview = await delivery({ action: 'preview', project: project.name, workflow: name })
    expect(preview.refusal).toBeNull()
    expect(preview.tasks.map((t: Json) => t.id)).toEqual([lenta, depois])
    expect(preview.full_access_dirs).toEqual([])
    expect((await fail('project_delivery', { action: 'start', project: project.name })).code).toBe(
      'validation'
    )

    const started = await delivery({ action: 'start', project: project.name, workflow: name })
    expect(started).toMatchObject({ status: 'ativa', route: `/project/${project.id}` })
    expect(started.target).toMatchObject({ kind: 'workflow', name })
    const again = await fail('project_delivery', {
      action: 'start',
      project: project.id,
      workflow: name
    })
    expect(again.code).toBe('app_state')
    expect(again.message).toContain('Este projeto já tem uma entrega aberta.')

    const pausing = await delivery({ action: 'pause', project: project.id })
    expect(pausing).toMatchObject({ status: 'pausada', pause_kind: 'usuario' })
    const paused = await until('a tarefa da vez terminar com a entrega pausada', async () => {
      const current = await delivery({ action: 'get', project: project.name })
      return current.tasks[0].result === 'ok' && current
    })
    expect(paused.status).toBe('pausada')
    expect(results(paused)).toEqual([[lenta, 'ok']])
    const open = await delivery({ action: 'list', workflow: name, open: true })
    expect(open.total).toBe(1)
    expect(open.deliveries[0]).toMatchObject({ id: started.id, status: 'pausada', done: 1 })

    await delivery({ action: 'resume', project: project.id, resume: 'continuar' })
    const done = await waitStatus(project.name, 'concluida')
    expect(results(done)).toEqual([
      [lenta, 'ok'],
      [depois, 'ok']
    ])
    expect((await delivery({ action: 'list', workflow: name, open: true })).total).toBe(0)
    expect((await delivery({ action: 'list', workflow: name, open: false })).total).toBe(1)
  })

  it('E2E-ENT-MCP-02 acesso total: só o confirm_token confirma as pastas, no início e na pasta nova', async () => {
    const dirA = tempDir()
    const dirB = tempDir()
    const dirC = tempDir()
    const project = await newProject({ working_dir: dirA })
    const w = await wf.write(`Total pelo MCP ${++seq}`, BY_NAME, { permission_mode: 'total' })
    const lenta = await newTask(project.name, 'DORMIR 5')
    const outra = await newTask(project.name, 'Em outra pasta')
    const args = { action: 'start', project: project.id, workflow: w }

    const asked = await fail('project_delivery', args)
    expect(asked.code).toBe('needs_confirmation')
    expect(asked.preview.dirs).toEqual([dirA])
    expect(asked.message).toContain(`permissão total na pasta ${dirA}`)
    expect(asked.message).toMatch(/perguntas Confirmar.+respondidas Sim/)
    const forged = await fail('project_delivery', { ...args, confirmed_dirs: [dirA] })
    expect(forged.code).toBe('validation')

    await api(`updateProject(${project.id}, ${JSON.stringify({ working_dir: dirC })})`)
    const moved = await fail('project_delivery', { ...args, confirm_token: asked.confirm_token })
    expect(moved.code).toBe('invalid_token')
    expect((await fail('project_delivery', { action: 'get', project: project.id })).code).toBe(
      'not_found'
    )
    await api(`updateProject(${project.id}, ${JSON.stringify({ working_dir: dirA })})`)

    const started = await confirmed(mcp, fail, 'project_delivery', args)
    expect(started.status).toBe('ativa')
    const [{ id: firstRun }] = query('SELECT id FROM workflow_runs WHERE delivery_id = ?', [
      started.id
    ])
    const first = await until('a execução da primeira tarefa', async () =>
      calls().find((c) => c.run === firstRun)
    )
    expect(first.cwd).toBe(dirA)
    expect((await getRun(firstRun)).auto_mode).toBe(true)
    await api(`terminalSetTaskWorkspace(${outra}, ${JSON.stringify({ working_dir: dirB })})`)

    const paused = await waitStatus(project.name, 'pausada')
    expect(paused).toMatchObject({ pause_kind: 'pasta', pending_dirs: [dirB] })
    const resume = { action: 'resume', project: project.id, resume: 'continuar' }
    const pending = await fail('project_delivery', resume)
    expect(pending.code).toBe('needs_confirmation')
    expect(pending.preview.dirs).toEqual([dirB])

    await mcp('project_delivery', { ...resume, confirm_token: pending.confirm_token })
    const done = await waitStatus(project.name, 'concluida')
    expect(results(done)).toEqual([
      [lenta, 'ok'],
      [outra, 'ok']
    ])
  })

  it('E2E-ENT-MCP-04 tentar de novo com pasta nova: nada roda até o confirm_token, sem aviso repetido', async () => {
    const dirA = tempDir()
    const dirB = tempDir()
    const project = await newProject({ working_dir: dirA })
    const w = await wf.write(`Total que falha ${++seq}`, BY_NAME, { permission_mode: 'total' })
    const falha = await newTask(project.name, 'FALHAR')
    const started = await confirmed(mcp, fail, 'project_delivery', {
      action: 'start',
      project: project.id,
      workflow: w
    })
    const failed = await waitStatus(project.name, 'pausada')
    expect(failed).toMatchObject({ pause_kind: 'falha', pending_dirs: [] })
    await api(`terminalSetTaskWorkspace(${falha}, ${JSON.stringify({ working_dir: dirB })})`)
    const runCount = (): number =>
      query('SELECT id FROM workflow_runs WHERE delivery_id = ?', [started.id]).length
    const notices = async (): Promise<number> =>
      ((await mcp('feed', { action: 'list', search: project.name })).items as Json[]).filter(
        (item) => item.title === `Entrega do projeto ${project.name} pausada`
      ).length
    expect(await notices()).toBe(1)

    const retry = { action: 'resume', project: project.id, resume: 'repetir' }
    const asked = await fail('project_delivery', retry)
    expect(asked.code).toBe('needs_confirmation')
    expect(asked.preview.dirs).toEqual([dirB])
    expect(asked.message).toMatch(/A tarefa não rodou.+falta confirmar/)
    const waiting = await delivery({ action: 'get', project: project.id })
    expect(waiting).toMatchObject({
      status: 'pausada',
      pause_kind: 'falha',
      reason: failed.reason,
      pending_dirs: [dirB]
    })
    expect(runCount()).toBe(1)
    expect(await notices()).toBe(1)

    const again = await mcp('project_delivery', { ...retry, confirm_token: asked.confirm_token })
    expect(again).toMatchObject({ status: 'ativa', pending_dirs: [] })
    const second = await until('a segunda tentativa na pasta nova', async () =>
      calls().find((c) => c.run !== failed.tasks[0].run_id && c.cwd === dirB)
    )
    expect(second.args).toContain('--dangerously-skip-permissions')
    expect(runCount()).toBe(2)
    const failedAgain = await until('a segunda falha', async () => {
      const current = await delivery({ action: 'get', project: project.id })
      return current.status === 'pausada' && current.tasks[0].run_id === second.run && current
    })
    expect(failedAgain).toMatchObject({ pause_kind: 'falha', pending_dirs: [] })
    expect(results(failedAgain)).toEqual([[falha, 'falhou']])
  })

  it('E2E-ENT-MCP-03 o token de um passo não lê nem mexe na entrega', async () => {
    const project = await newProject()
    const reads = ['get', 'list', 'preview', 'stop'].map(
      (action) => `CHAMAR project_delivery ${JSON.stringify({ action, project: project.id })}`
    )
    const w = await wf.write(`Passo curioso ${++seq}`, linear(reads.join('\n')))
    await newTask(project.name, 'Tarefa do passo')

    await delivery({ action: 'start', project: project.id, workflow: w })
    const done = await waitStatus(project.name, 'concluida')

    const run = await getRun(done.tasks[0].run_id)
    const replies = toolReplies(run.output)
    expect(replies).toHaveLength(4)
    for (const reply of replies) {
      expect(reply).toMatchObject({ ok: false, code: 'forbidden' })
      expect(reply.message).toContain('project_delivery não está disponível para um passo')
    }
  })
})
