import { mkdirSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { api, linear, loop, ofMember, tempDir } from './fixtures'
import { at, e2eApp, edge, type Json } from './harness'

const app = e2eApp()
const { dir, mcp, fail, calls, waitRun, stop, start, sql } = app
const wf = api(mcp, fail)
const home = join(dir, 'home')

let agentId = 0
let teamId = 0
let memberId = 0

const callsOf = (runId: number): Json[] => calls().filter((c) => c.run === runId)
const workflowNames = async (): Promise<string[]> =>
  ((await mcp('list_workflows', {})).workflows as Json[]).map((w) => w.name)
const teamNames = async (): Promise<string[]> =>
  ((await mcp('list_workflows', {})).teams as Json[]).map((t) => t.name)
const graphOf = async (workflowId: number): Promise<Json> =>
  (await mcp('list_workflows', { workflow_id: workflowId })).workflow

beforeAll(async () => {
  agentId = await wf.agent('Agente grafo')
  teamId = await wf.team('Time grafo')
  memberId = await wf.member(teamId, 'Executor', agentId)
})

afterEach(() => wf.cancelAll())

describe('grafo e gravação', () => {
  const node = (id: string, type: string, x: number, extra: Json = {}): Json => ({
    id,
    type,
    position: at(x),
    ...extra
  })
  const badGraphs = (): [string, Json][] => {
    const noLimit = loop(1)
    delete noLimit.edges[2].max_loops
    return [
      [
        'inicio_ausente',
        {
          nodes: [node('a', 'instrucao', 0, { prompt: 'x' }), node('fim', 'fim', 280)],
          edges: [edge('a', 'fim')]
        }
      ],
      [
        'inicio_repetido',
        {
          nodes: [node('inicio', 'inicio', 0), node('i2', 'inicio', 0), node('fim', 'fim', 280)],
          edges: [edge('inicio', 'fim'), edge('i2', 'fim')]
        }
      ],
      [
        'ciclo_sem_condicao',
        {
          nodes: [
            node('inicio', 'inicio', 0),
            node('a', 'instrucao', 280, { prompt: 'a' }),
            node('b', 'instrucao', 560, { prompt: 'b' }),
            node('fim', 'fim', 840)
          ],
          edges: [edge('inicio', 'a'), edge('a', 'b'), edge('b', 'a'), edge('b', 'fim')]
        }
      ],
      ['laco_sem_limite', noLimit],
      [
        'pergunta_saida_solta',
        {
          nodes: [
            node('inicio', 'inicio', 0),
            node('q', 'pergunta', 280, { prompt: 'Ok?', ask: 'confirmar' }),
            node('fim', 'fim', 560)
          ],
          edges: [edge('inicio', 'q'), edge('q', 'fim', 'sim')]
        }
      ],
      ['variavel_no_inexistente', linear('{{no.fantasma.saida}}')],
      ['membro_em_workflow_global', ofMember(memberId)],
      [
        'sem_agente',
        {
          nodes: [
            node('inicio', 'inicio', 0),
            node('a', 'agente', 280, { agent_id: 999_999, prompt: 'x' }),
            node('fim', 'fim', 560)
          ],
          edges: [edge('inicio', 'a'), edge('a', 'fim')]
        }
      ],
      [
        'no_inalcancavel',
        {
          nodes: [...linear('x').nodes, node('solto', 'instrucao', 280, { prompt: 'solto' })],
          edges: [...linear('x').edges, edge('solto', 'fim')]
        }
      ]
    ]
  }

  it('grafo com erro não grava nada, nem por cima de um workflow bom', async () => {
    const good = await wf.write('Bom', linear('ok'))
    for (const [code, graph] of badGraphs()) {
      for (const args of [
        { name: 'Ruim', graph },
        { workflow_id: good, graph }
      ]) {
        const refused = await fail('write_workflow', args)
        expect(refused.code).toBe('validation')
        expect(refused.message).toMatch(/^O grafo tem erro e não foi gravado: /)
        expect((refused.issues as Json[]).map((i) => i.code)).toContain(code)
      }
    }
    expect(await workflowNames()).not.toContain('Ruim')
    expect((await graphOf(good)).graph).toEqual(linear('ok'))
    const done = await waitRun(await wf.run(good), 'ok')
    expect(done.output).toBe('ECO: ok')
  })

  it('variáveis, Condição e Fim de falha de ponta a ponta', async () => {
    const w = await wf.write('Variáveis', {
      nodes: [
        node('inicio', 'inicio', 0),
        node('a', 'instrucao', 280, { prompt: '{{entrada}}' }),
        node('c', 'condicao', 560, { condition: { type: 'regra', rule: 'contem', value: 'BOM' } }),
        node('b', 'instrucao', 840, { prompt: 'veio {{anterior}} e {{no.a.saida}}' }),
        node('fim', 'fim', 1120),
        node('fimRuim', 'fim', 1120, { result: 'falhou' })
      ],
      edges: [
        edge('inicio', 'a'),
        edge('a', 'c'),
        edge('c', 'b', 'sim'),
        edge('c', 'fimRuim', 'nao'),
        edge('b', 'fim')
      ]
    })

    const good = await waitRun(await wf.run(w, 'BOM dia'), 'ok')
    expect(good.output).toBe('ECO: veio ECO: BOM dia e ECO: BOM dia')
    expect(callsOf(good.id)).toHaveLength(2)

    const bad = await waitRun(await wf.run(w, 'ruim'), 'falhou')
    expect(bad.error).toBe('A execução terminou num Fim marcado como falha.')
    expect(callsOf(bad.id)).toHaveLength(1)
    expect((bad.steps as Json[]).map((s) => s.node_id)).not.toContain('b')
  })

  it('permissão total e pasta só mudam com o confirm_token da mesma operação', async () => {
    const d1 = tempDir()
    const d2 = tempDir()
    const args = { name: 'T', graph: linear('x'), permission_mode: 'total', working_dir: d1 }

    const preview = await fail('write_workflow', args)
    expect(preview.code).toBe('needs_confirmation')
    expect(preview.preview.changes.join(' ')).toContain('permissão total')
    expect(preview.preview.changes.join(' ')).toContain(d1)
    expect(await workflowNames()).not.toContain('T')

    const swapped = await fail('write_workflow', {
      ...args,
      working_dir: d2,
      confirm_token: preview.confirm_token
    })
    expect(swapped.code).not.toBe('needs_confirmation')
    expect(await workflowNames()).not.toContain('T')

    const fresh = await fail('write_workflow', args)
    const saved = await mcp('write_workflow', { ...args, confirm_token: fresh.confirm_token })
    expect(saved.workflow).toMatchObject({ name: 'T', permission_mode: 'total', working_dir: d1 })

    const plain = await mcp('write_workflow', {
      workflow_id: saved.workflow.id,
      description: 'só texto'
    })
    expect(plain.workflow.description).toBe('só texto')
  })

  it('pasta protegida é recusada antes de pedir confirmação', async () => {
    const link = join(tempDir(), 'etc-link')
    symlinkSync('/etc', link)
    mkdirSync(join(home, 'proj'), { recursive: true })
    const protectedDirs = [
      '/etc',
      '/',
      home,
      join(home, '.ssh'),
      join(home, 'proj', '..', '.config'),
      link
    ]

    for (const working_dir of protectedDirs) {
      const asWorkflow = await fail('write_workflow', {
        name: 'Protegido',
        graph: linear('x'),
        working_dir
      })
      const asTeam = await fail('manage_teams', {
        entity: 'team',
        action: 'create',
        fields: { default_model: 'Haiku 5.5', name: 'Protegido', working_dir }
      })
      for (const refused of [asWorkflow, asTeam]) {
        expect(refused.code, working_dir).toBe('validation')
        expect(refused.confirm_token).toBeUndefined()
      }
    }
    expect(await workflowNames()).not.toContain('Protegido')
    expect(await teamNames()).not.toContain('Protegido')

    const normal = await fail('write_workflow', {
      name: 'Subpasta',
      graph: linear('x'),
      working_dir: join(home, 'proj')
    })
    expect(normal.code).toBe('needs_confirmation')
  })
})

describe('pasta da execução', () => {
  it('segue a ordem task → workflow → projeto → time → home', async () => {
    const [d1, d2, d3, d4] = [tempDir(), tempDir(), tempDir(), tempDir()]
    const team = await wf.team('Time pastas', { working_dir: d4 })
    const member = await wf.member(team, 'Pastas', agentId)
    const project = await mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Projeto pastas',
      fields: { working_dir: d3 }
    })
    const projectId = typeof project.created === 'number' ? project.created : project.created.id
    const w = await wf.write('Pastas', ofMember(member, 'eco'), {
      team_id: team,
      project_id: projectId,
      working_dir: d2
    })
    const { created: task } = await mcp('create_task', { name: 'Task pastas', working_dir: d1 })

    const dirOf = async (extra: Json = {}): Promise<string> => {
      const done = await waitRun(await wf.run(w, undefined, extra), 'ok')
      expect(callsOf(done.id)[0].cwd).toBe(done.working_dir)
      return done.working_dir
    }
    expect(await dirOf({ task_id: task })).toBe(d1)
    expect(await dirOf()).toBe(d2)
    const preview = await fail('write_workflow', { workflow_id: w, working_dir: null })
    await mcp('write_workflow', {
      workflow_id: w,
      working_dir: null,
      confirm_token: preview.confirm_token
    })
    expect(await dirOf()).toBe(d3)
    await mcp('write_workflow', { workflow_id: w, project_id: null })
    expect(await dirOf()).toBe(d4)
    const teamPreview = await fail('manage_teams', {
      entity: 'team',
      action: 'update',
      id: team,
      fields: { working_dir: null }
    })
    await mcp('manage_teams', {
      entity: 'team',
      action: 'update',
      id: team,
      fields: { working_dir: null },
      confirm_token: teamPreview.confirm_token
    })
    expect(await dirOf()).toBe(home)
  })

  it('permissão total sem pasta não roda na pasta pessoal; restrito roda', async () => {
    const total = await wf.write('Total sem pasta', linear('eco'), { permission_mode: 'total' })
    const failed = await waitRun(await wf.run(total), 'falhou')
    expect(failed.error).toMatch(
      /^Sem pasta de trabalho, o workflow rodaria com permissão total na sua pasta pessoal \(/
    )
    expect(callsOf(failed.id)).toEqual([])

    const restricted = await wf.write('Restrito sem pasta', linear('eco'))
    const done = await waitRun(await wf.run(restricted), 'ok')
    expect(done.working_dir).toBe(home)
  })

  it('pasta protegida já gravada não roda, e o workflow continua editável', async () => {
    const w = await wf.write('Já protegido', linear('eco'))
    await stop()
    sql(`UPDATE workflows SET working_dir = '/etc' WHERE id = ${w}`)
    await start()

    const failed = await waitRun(await wf.run(w), 'falhou')
    expect(failed.error).toContain('/etc')
    expect(callsOf(failed.id)).toEqual([])
    const edited = await mcp('write_workflow', { workflow_id: w, description: 'x' })
    expect(edited.workflow).toMatchObject({ description: 'x', working_dir: '/etc' })
    const moved = await fail('write_workflow', { workflow_id: w, working_dir: '/usr' })
    expect(moved.code).toBe('validation')
  })

  it('rodar a partir da task com permissão total em pasta diferente pede confirmação', async () => {
    const [d1, d2] = [tempDir(), tempDir()]
    const w = await wf.write('Total da task', linear('eco'), {
      permission_mode: 'total',
      working_dir: d2
    })
    const { created: task } = await mcp('create_task', { name: 'Com pasta', working_dir: d1 })
    const { created: plain } = await mcp('create_task', { name: 'Sem pasta' })
    const before = (await mcp('workflow_runs', { action: 'list', workflow_id: w })).runs.length

    const asked = await fail('run_workflow', { workflow_id: w, task_id: task })
    expect(asked.code).toBe('needs_confirmation')
    expect(asked.message).toContain(`permissão total na pasta ${d1}`)
    expect((await mcp('workflow_runs', { action: 'list', workflow_id: w })).runs).toHaveLength(
      before
    )

    const { run_id } = await mcp('run_workflow', {
      workflow_id: w,
      task_id: task,
      confirm_token: asked.confirm_token
    })
    expect((await waitRun(run_id, 'ok')).working_dir).toBe(d1)
    const history = JSON.stringify(await mcp('task_history', { action: 'read', task_id: task }))
    expect(history).toContain(`Workflow \\"Total da task\\" disparado: execução #${run_id}`)

    const direct = await mcp('run_workflow', { workflow_id: w, task_id: plain })
    expect((await waitRun(direct.run_id, 'ok')).working_dir).toBe(d2)

    const missing = await fail('run_workflow', { workflow_id: w, task_id: 999_999 })
    expect(missing.message).toBe('Task 999999 não existe.')
    const { runs } = await mcp('workflow_runs', { action: 'list', workflow_id: w })
    expect(runs).toHaveLength(before + 2)
  })
})
