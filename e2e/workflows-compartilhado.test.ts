import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api, ofMember, toolReplies } from './fixtures'
import { e2eApp, stepOf, until, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, calls, getRun, waitRun, query, sql, stop, start } = app
const wf = api(mcp, fail)

let agentId = 0
let connect = 0
let mobile = 0
let dev = 0
let engineer = 0
let junior = 0
let shared = 0

const systemPrompt = (runId: number): string => {
  const args = calls().find((c) => c.run === runId)!.args
  return args[args.indexOf('--append-system-prompt') + 1]
}
const update = (id: number, fields: Json): Promise<Json> =>
  mcp('manage_teams', { entity: 'member', action: 'update', id, fields })
const setEntry = (team_id: number, entries: Json[]): Promise<Json> =>
  mcp('manage_teams', { entity: 'entry', action: 'set', team_id, entries })
const listed = async (id: number): Promise<Json> =>
  ((await mcp('list_workflows', {})).workflows as Json[]).find((w) => w.id === id) as Json
const runsOf = (): number => query('SELECT COUNT(*) AS n FROM workflow_runs')[0].n

beforeAll(async () => {
  agentId = await wf.agent('Agente geral')
  connect = await wf.team('Connect')
  mobile = await wf.team('Mobile')
  const lead = await wf.member(connect, 'Tech Lead Connect', await wf.agent('Líder Connect'))
  dev = await wf.member(connect, 'Dev Connect', agentId, { reports_to_member_id: lead })
  engineer = await wf.member(mobile, 'Engenheiro Mobile', agentId)
  junior = await wf.member(mobile, 'Júnior Mobile', await wf.agent('Júnior'))
  shared = await wf.write('Demanda', ofMember(dev), { team_id: connect })
})

afterEach(() => wf.cancelAll())

describe('workflow usado por dois times', () => {
  it('sem vínculo é recusado; com ele, o passo roda com a identidade do membro do outro time', async () => {
    const refused = await fail('run_workflow', { workflow_id: shared, team_id: mobile })
    expect(refused.message).toBe(
      'O time Mobile não roda o workflow "Demanda": o time não está ligado a ele.'
    )
    expect(
      (
        await fail('manage_teams', {
          entity: 'member',
          action: 'update',
          id: engineer,
          fields: { workflow_ids: [shared] }
        })
      ).message
    ).toContain('o time não está ligado a ele')
    expect((await listed(shared)).shared_with).toEqual([])

    // Sem mapa: os cargos são diferentes, e a sugestão sai pelo agente.
    await mcp('write_workflow', { workflow_id: shared, shared_with: [{ team: 'Mobile' }] })
    expect((await listed(shared)).shared_with).toEqual([
      {
        team_id: mobile,
        team_name: 'Mobile',
        member_map: { [dev]: engineer },
        problem: null,
        notice: null
      }
    ])

    const own = await waitRun(await wf.run(shared, 'um'), 'ok')
    expect(own.team_id).toBe(connect)
    expect(systemPrompt(own.id)).toContain('Dev Connect')

    const other = await waitRun(await wf.run(shared, 'dois', { team_id: mobile }), 'ok')
    expect(other.team_id).toBe(mobile)
    expect(stepOf(other, 'membro')).toMatchObject({
      member_id: engineer,
      member_role: 'Engenheiro Mobile'
    })
    expect(systemPrompt(other.id)).toContain('Engenheiro Mobile')
    expect(systemPrompt(other.id)).not.toContain('Connect')
  })

  it('tarefa entregue ao time roda o workflow de entrada, e as filas dos dois andam juntas', async () => {
    await mcp('write_workflow', { workflow_id: shared, graph: ofMember(dev, 'DORMIR 30') })
    await setEntry(mobile, [{ workflow_id: shared }])
    const own = await wf.run(shared)
    const task = (await mcp('create_task', { name: 'Tela de login' })).created
    await mcp('update_task', { id: task, team: 'Mobile' })
    const [received] = (await mcp('workflow_runs', { action: 'list', task_id: task })).runs
    expect(received).toMatchObject({ workflow_id: shared, team_id: mobile })
    await until('as duas rodando ao mesmo tempo', async () => {
      const states = await Promise.all([getRun(own), getRun(received.id)])
      return states.every((r) => r.status === 'rodando' && stepOf(r, 'membro'))
    })
    expect(stepOf(await getRun(received.id), 'membro').member_id).toBe(engineer)
  })

  it('membro do outro time dispara por run_workflow e a sub-execução é do time dele', async () => {
    await mcp('write_workflow', { workflow_id: shared, graph: ofMember(dev) })
    await update(engineer, { workflow_ids: [shared] })
    const caller = await wf.write(
      'Chama o compartilhado',
      ofMember(engineer, `RODAR_WORKFLOW ${shared} entrega`),
      { team_id: mobile }
    )
    const done = await waitRun(await wf.run(caller), 'ok')
    expect(stepOf(done, 'membro').output).toContain('SUB ok: ECO: entrega')
    const sub = await getRun(done.sub_runs[0].id)
    expect([sub.workflow_id, sub.team_id]).toEqual([shared, mobile])
    expect(stepOf(sub, 'membro').member_id).toBe(engineer)
  })

  it('a delegação só enxerga os subordinados do time que roda', async () => {
    const delegate = (member: string): string =>
      `CHAMAR delegate_to_member ${JSON.stringify({ member, instruction: 'oi' })}`
    await mcp('write_workflow', {
      workflow_id: shared,
      graph: ofMember(dev, `${delegate('Júnior Mobile')}\n${delegate('Dev Connect')}`)
    })
    const done = await waitRun(await wf.run(shared, undefined, { team_id: mobile }), 'ok')
    const [inside, outside] = toolReplies(stepOf(done, 'membro').output)
    expect(inside).toMatchObject({ ok: true, member_id: junior })
    expect(outside.ok).toBe(false)
  })
})

describe('juntar a duplicata', () => {
  it('a execução antiga continua legível sob o workflow mantido e nenhuma some', async () => {
    await mcp('write_workflow', { workflow_id: shared, graph: ofMember(dev) })
    const copy = await wf.write('Demanda Mobile', ofMember(engineer), { team_id: mobile })
    const old = await waitRun(await wf.run(copy, 'antiga'), 'ok')
    const logs = app.runFiles(old.id)
    expect(logs.length).toBeGreaterThan(0)
    const before = runsOf()

    const args = { workflow_id: shared, merge_from: copy, member_map: { [dev]: engineer } }
    const preview = await fail('write_workflow', args)
    expect(preview).toMatchObject({ code: 'needs_confirmation', preview: { runs: 1 } })
    expect(runsOf()).toBe(before)
    await mcp('write_workflow', { ...args, confirm_token: preview.confirm_token })

    expect(await listed(copy)).toBeUndefined()
    expect(runsOf()).toBe(before)
    const after = await getRun(old.id)
    expect(after).toMatchObject({ workflow_id: shared, team_id: mobile, output: old.output })
    expect(stepOf(after, 'membro')).toMatchObject({ member_role: 'Engenheiro Mobile' })
    expect(app.runFiles(old.id)).toEqual(logs)
    const again = await waitRun(await wf.run(shared, 'nova', { team_id: mobile }), 'ok')
    expect(stepOf(again, 'membro').member_id).toBe(engineer)
  })
})

describe('banco de antes do vínculo', () => {
  it('abre, cria a tabela e mantém workflows, times e execuções', async () => {
    const counts = (): Json =>
      query(
        `SELECT (SELECT COUNT(*) FROM workflows) AS workflows,
           (SELECT COUNT(*) FROM team_members) AS members,
           (SELECT COUNT(*) FROM workflow_runs) AS runs`
      )[0]
    const before = counts()
    await stop()
    sql('DROP TABLE workflow_team_links')
    sql('PRAGMA user_version = 24')
    await start()
    expect(counts()).toEqual(before)
    expect(query('PRAGMA user_version')[0].user_version).toBeGreaterThan(24)
    expect((await listed(shared)).shared_with).toEqual([])
    await waitRun(await wf.run(shared, 'dono'), 'ok')
    await mcp('write_workflow', { workflow_id: shared, shared_with: [{ team: mobile }] })
    await waitRun(await wf.run(shared, 'outro', { team_id: mobile }), 'ok')
  })
})
