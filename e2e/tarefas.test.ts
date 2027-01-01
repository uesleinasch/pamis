import { describe, expect, it } from 'vitest'
import { e2eApp, timeInvariantViolations, type Json } from './harness'

const { mcp, call, query, restart, stop, start, sql } = e2eApp()

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const session = (action: string, taskId: number, extra: Json = {}): Promise<Json> =>
  mcp('work_session', {
    action,
    task_id: taskId,
    ...(action === 'start' ? {} : { summary: 'e2e' }),
    ...extra
  })
const taskRow = (id: number): Json => query('SELECT * FROM tasks WHERE id = ?', [id])[0]
const openEntries = (id: number): Json[] =>
  query('SELECT * FROM time_entries WHERE task_id = ? AND end_time IS NULL', [id])
const statusEvents = (id: number): string[] =>
  query('SELECT from_status, to_status FROM task_status_events WHERE task_id = ? ORDER BY id', [
    id
  ]).map((e) => `${e.from_status}→${e.to_status}`)
const expectInvariants = (...ids: number[]): void =>
  expect(timeInvariantViolations(query, ids)).toEqual([])
const confirmToken = async (name: string, args: Json): Promise<string> => {
  const first = await call(name, args)
  expect(first.body.code).toBe('needs_confirmation')
  return first.body.confirm_token as string
}

const startAgain = async (id: number): Promise<void> => {
  const again = await call('timer', { action: 'start', task_id: id })
  if (again.isError) expect(again.body.code).toBe('app_state')
}

describe('Tarefas, status e tempo', () => {
  it('E2E-TAR-01 task bloqueada não entra em execução e libera ao concluir a dependência', async () => {
    const a = await create('Escrever notas da v3.17.0')
    const b = await create('Publicar release v3.17.0')
    await mcp('task_dependencies', { action: 'add', task_id: b, depends_on_id: a })
    const eventsBefore = statusEvents(b)

    for (const [tool, args] of [
      ['work_session', { action: 'start', task_id: b }],
      ['timer', { action: 'start', task_id: b }],
      ['update_task', { id: b, status: 'executando' }]
    ] as const) {
      const refused = await call(tool, args)
      expect(refused.isError, tool).toBe(true)
      expect(refused.body.code, tool).toBe('app_state')
    }
    expect(taskRow(b)).toMatchObject({ status: 'inbox', is_running: 0 })
    expect(query('SELECT id FROM time_entries WHERE task_id = ?', [b])).toEqual([])
    expect(statusEvents(b)).toEqual(eventsBefore)

    await session('start', a)
    await session('finish', a, { summary: 'notas prontas' })
    expect((await mcp('get_task', { id: b })).task.is_blocked).toBe(false)

    await session('start', b)
    expect(taskRow(b)).toMatchObject({ status: 'executando', is_running: 1 })
    expect(openEntries(b)).toHaveLength(1)
    expectInvariants(a, b)
  })

  it('E2E-TAR-02 timer único: vários pedidos de início abrem uma sessão só', async () => {
    const t = await create('Revisar PR #327 do guard de comandos')
    await mcp('timer', { action: 'start', task_id: t })
    const [first] = openEntries(t)
    await session('start', t)
    await startAgain(t)
    expect(openEntries(t)).toEqual([first])

    await Promise.all([startAgain(t), startAgain(t)])
    expect(openEntries(t)).toEqual([first])

    await restart()
    await session('start', t)
    expect(openEntries(t)).toHaveLength(1)
    expectInvariants(t)
  })

  it('E2E-TAR-03 sair de executando por qualquer caminho para o timer e fecha a sessão', async () => {
    const ids = [
      await create('Ligar para a contabilidade'),
      await create('Estudar FTS5'),
      await create('Arrumar o backup do NAS')
    ]
    for (const id of ids) await session('start', id)

    await mcp('update_task', {
      id: ids[0],
      status: 'aguardando',
      waiting_for: 'Retorno do contador'
    })
    await mcp('bulk_update_tasks', { ids: [ids[1]], status: 'someday' })
    await session('pause', ids[2], { summary: 'parei no rsync' })

    for (const id of ids) {
      expect(taskRow(id).is_running).toBe(0)
      expect(openEntries(id)).toEqual([])
      const [closed] = query('SELECT * FROM time_entries WHERE task_id = ?', [id])
      expect(closed.duration_seconds).toBeGreaterThanOrEqual(0)
      expect(Date.parse(closed.end_time)).toBeGreaterThanOrEqual(Date.parse(closed.start_time))
    }
    const { running } = await mcp('timer', { action: 'status' })
    expect((running as Json[]).filter((r) => ids.includes(r.id))).toEqual([])
    expectInvariants(...ids)
  })

  it('E2E-TAR-04 finalizar o pai fecha as subtarefas abertas; a última subtarefa não fecha o pai', async () => {
    const created = await mcp('create_task', {
      name: 'Migrar o blog para Astro',
      subtasks: [
        { name: 'Exportar posts' },
        { name: 'Montar layout' },
        { name: 'Configurar deploy' }
      ]
    })
    const p = created.created as number
    const subs = (created.subtasks as Json[]).map((s) => s.id as number)
    let last: Json = {}
    for (const s of subs) {
      await session('start', s)
      last = await session('finish', s)
    }
    expect(taskRow(p).status).toBe('executando')
    expect(last.hint).toMatch(/pai continua aberta/)

    const s4 = await create('Redirecionar URLs antigas', { parent_task_id: p })
    await session('start', s4)
    await mcp('update_task', { id: p, status: 'finalizada' })

    expect(taskRow(p).status).toBe('finalizada')
    expect(taskRow(s4)).toMatchObject({ status: 'finalizada', is_running: 0 })
    expect(openEntries(s4)).toEqual([])
    expect(statusEvents(s4).filter((e) => e.endsWith('→finalizada'))).toEqual([
      'executando→finalizada'
    ])
    expectInvariants(p, s4, ...subs)
  })

  it('E2E-TAR-05 pai bloqueado: recusa as finalizações sem gravação parcial', async () => {
    const d = await create('Assinar contrato do fornecedor')
    const created = await mcp('create_task', {
      name: 'Implantar o ERP',
      subtasks: [{ name: 'Importar cadastro' }, { name: 'Treinar equipe' }]
    })
    const p = created.created as number
    const [s1, s2] = (created.subtasks as Json[]).map((s) => s.id as number)
    await mcp('task_dependencies', { action: 'add', task_id: p, depends_on_id: d })

    const parentRefused = await call('update_task', { id: p, status: 'finalizada' })
    expect(parentRefused.body.code).toBe('app_state')
    await session('start', s1)
    const childRefused = await call('work_session', {
      action: 'finish',
      task_id: s1,
      summary: 'cadastro importado'
    })
    expect(childRefused.body.code).toBe('app_state')
    for (const id of [p, s1, s2]) {
      expect(taskRow(id).status).not.toBe('finalizada')
      expect(statusEvents(id).filter((e) => e.endsWith('→finalizada'))).toEqual([])
    }

    await session('start', d)
    await session('finish', d)
    await session('start', s1)
    await session('finish', s1, { summary: 'cadastro importado' })
    await mcp('update_task', { id: p, status: 'finalizada' })
    expect([p, s1, s2].map((id) => taskRow(id).status)).toEqual([
      'finalizada',
      'finalizada',
      'finalizada'
    ])
    expectInvariants(d, p, s1, s2)
  })

  it('[CORE-06] E2E-TAR-06 dependência entre pai e filha é recusada e as duas fecham', async () => {
    const created = await mcp('create_task', {
      name: 'Épico: novo onboarding',
      subtasks: [{ name: 'Desenhar o fluxo' }]
    })
    const p = created.created as number
    const s = created.subtasks[0].id as number
    const added = await call('task_dependencies', { action: 'add', task_id: p, depends_on_id: s })
    expect(added.body.code).toBe('validation')
    expect(query('SELECT * FROM task_dependencies WHERE task_id = ?', [p])).toEqual([])

    await session('start', s)
    const finishS = await call('work_session', { action: 'finish', task_id: s, summary: 'fluxo' })
    expect(finishS.isError, JSON.stringify(finishS.body)).toBe(false)
    const finishP = await call('work_session', { action: 'finish', task_id: p, summary: 'épico' })
    expect(finishP.isError, JSON.stringify(finishP.body)).toBe(false)
    expect([taskRow(p).status, taskRow(s).status]).toEqual(['finalizada', 'finalizada'])
  })

  describe('E2E-TAR-07 create_task com status segue as regras de update_task', () => {
    it('[CORE-04] finalizada na criação gera a próxima ocorrência da recorrência', async () => {
      const a = await create('Pagar DAS', {
        status: 'finalizada',
        scheduled_date: '2026-12-14',
        recurrence: { type: 'monthly', day_of_month: 20 }
      })
      expect(statusEvents(a)).toContain('inbox→finalizada')
      expect(
        query(
          "SELECT scheduled_date FROM tasks WHERE recurrence_source_id = ? AND status != 'finalizada'",
          [a]
        )
      ).toEqual([{ scheduled_date: '2026-12-20' }])
    })

    it('[CORE-04] subtarefa finalizada sob pai bloqueado é recusada e nada é criado', async () => {
      const d = await create('Aprovar orçamento da integração')
      const p = await create('Integrar com o ERP')
      await mcp('task_dependencies', { action: 'add', task_id: p, depends_on_id: d })
      const before = query('SELECT COUNT(*) AS n FROM tasks')[0].n
      const refused = await call('create_task', {
        name: 'Homologar integração',
        parent_task_id: p,
        status: 'finalizada'
      })
      expect(refused.body.code).toBe('app_state')
      expect(query('SELECT COUNT(*) AS n FROM tasks')[0].n).toBe(before)
    })

    it('[CORE-04] executando na criação não liga timer e aponta work_session start', async () => {
      const created = await mcp('create_task', {
        name: 'Subir hotfix do login',
        status: 'executando'
      })
      expect(taskRow(created.created)).toMatchObject({ status: 'executando', is_running: 0 })
      expect(created.hint).toMatch(/work_session start/)
    })
  })

  it('E2E-TAR-08 recorrência: próxima ocorrência na data certa e desfeita ao reabrir', async () => {
    const w = await create('Revisão semanal', {
      scheduled_date: '2026-12-14',
      recurrence: { type: 'weekly' }
    })
    await session('start', w)
    await session('finish', w)
    const [w2] = query('SELECT * FROM tasks WHERE recurrence_source_id = ?', [w])
    expect(w2).toMatchObject({
      status: 'inbox',
      scheduled_date: '2026-12-21',
      name: 'Revisão semanal'
    })

    const m = await create('Fechar o mês', {
      scheduled_date: '2027-01-31',
      recurrence: { type: 'monthly' }
    })
    await mcp('update_task', { id: m, status: 'finalizada' })
    const [m2] = query('SELECT * FROM tasks WHERE recurrence_source_id = ?', [m])
    expect(m2.scheduled_date).toBe('2027-02-28')
    await mcp('update_task', { id: m2.id, status: 'finalizada' })
    const [m3] = query('SELECT * FROM tasks WHERE recurrence_source_id = ?', [m2.id])
    expect(m3.scheduled_date).toBe('2027-03-31')

    await mcp('update_task', { id: w, status: 'proximas' })
    expect((await call('get_task', { id: w2.id })).body.code).toBe('not_found')
    expect(taskRow(w)).toMatchObject({ status: 'proximas' })
    expect(taskRow(w).recurrence_rule).toBeTruthy()
  })

  describe('E2E-TAR-09 reabrir e finalizar de novo não duplica a série', () => {
    const openOfSeries = (name: string): number =>
      query(
        "SELECT COUNT(*) AS n FROM tasks WHERE name = ? AND status != 'finalizada' AND recurrence_rule IS NOT NULL",
        [name]
      )[0].n

    it('[CORE-09] ocorrência seguinte já trabalhada', async () => {
      const name = 'Regar as plantas'
      const a = await create(name, { scheduled_date: '2026-12-14', recurrence: { type: 'daily' } })
      await mcp('update_task', { id: a, status: 'finalizada' })
      const [a1] = query('SELECT id FROM tasks WHERE recurrence_source_id = ?', [a])
      await session('start', a1.id)
      await session('pause', a1.id)
      await mcp('update_task', { id: a, status: 'proximas' })
      await mcp('update_task', { id: a, status: 'finalizada' })
      expect(openOfSeries(name)).toBe(1)
    })

    it('[CORE-09] duas ocorrências já finalizadas', async () => {
      const name = 'Trocar a água do filtro'
      const a = await create(name, { scheduled_date: '2026-12-14', recurrence: { type: 'daily' } })
      await mcp('update_task', { id: a, status: 'finalizada' })
      const [a1] = query('SELECT id FROM tasks WHERE recurrence_source_id = ?', [a])
      await mcp('update_task', { id: a1.id, status: 'finalizada' })
      await mcp('update_task', { id: a, status: 'proximas' })
      await mcp('update_task', { id: a, status: 'finalizada' })
      expect(openOfSeries(name)).toBe(1)
    })
  })

  // Decisão (docs/estabilidade/decisoes.md): a sessão fecha no último sinal de vida do app e o
  // Feed avisa o tempo cortado.
  describe('E2E-TAR-10 sessão aberta que atravessa crash ou Sair não vira horas fantasmas', () => {
    const FIFTEEN_HOURS = 54_000

    for (const signal of ['SIGKILL', 'SIGTERM'] as const) {
      it(`[CORE-02] ${signal === 'SIGKILL' ? 'crash' : 'Sair'} com 15 h de app fechado`, async () => {
        const t = await create(`Refatorar o módulo de cobrança (${signal})`)
        await session('start', t)
        await stop(signal)
        sql(
          `UPDATE time_entries SET start_time = strftime('%Y-%m-%dT%H:%M:%fZ','now','-15 hours') WHERE task_id = ${t} AND end_time IS NULL`
        )
        await start()

        expect(openEntries(t)).toEqual([])
        expect(taskRow(t).total_seconds).toBeLessThan(FIFTEEN_HOURS * 0.9)
        const { items } = await mcp('feed', { action: 'list' })
        expect((items as Json[]).some((item) => item.task_id === t)).toBe(true)
        expectInvariants(t)
      })
    }
  })

  it('E2E-TAR-11 crash de poucos segundos: o timer segue coerente', async () => {
    const first = await create('Escrever o ADR 0006')
    const second = await create('Responder e-mails')
    await session('start', first)
    await session('start', second)
    const before = [openEntries(first)[0], openEntries(second)[0]]

    // Decisão: a sessão pode fechar no último sinal de vida; o teste não fixa se ela segue aberta.
    await restart('SIGKILL')
    const { running } = await mcp('timer', { action: 'status' })
    const open = [first, second].filter((id) => openEntries(id).length === 1)
    expect(
      (running as Json[]).map((r) => r.id).filter((id) => [first, second].includes(id))
    ).toEqual(expect.arrayContaining(open))

    await session('pause', first, { summary: 'rascunho pronto' })
    expect(openEntries(first)).toEqual([])
    const now = Date.now()
    for (const entry of query('SELECT * FROM time_entries WHERE id IN (?, ?)', [
      before[0].id,
      before[1].id
    ])) {
      const end = entry.end_time ? Date.parse(entry.end_time) : now
      const elapsed = (end - Date.parse(entry.start_time)) / 1000
      expect(elapsed).toBeLessThanOrEqual((now - Date.parse(before[0].start_time)) / 1000 + 2)
      if (entry.end_time) expect(Math.abs(entry.duration_seconds - elapsed)).toBeLessThanOrEqual(2)
    }
    expectInvariants(first, second)
  })

  it('[CORE-14] E2E-TAR-12 work_session finish recusado não derruba o timer', async () => {
    const d = await create('Receber o laudo do engenheiro')
    const created = await mcp('create_task', {
      name: 'Reformar a cozinha',
      subtasks: [{ name: 'Trocar o piso' }]
    })
    const p = created.created as number
    const s1 = created.subtasks[0].id as number
    await mcp('task_dependencies', { action: 'add', task_id: p, depends_on_id: d })
    await session('start', s1)
    const [entry] = openEntries(s1)

    const refused = await call('work_session', { action: 'finish', task_id: s1, summary: 'feito' })
    expect(refused.body.code).toBe('app_state')
    expect(taskRow(s1)).toMatchObject({ status: 'executando', is_running: 1 })
    expect(openEntries(s1)).toEqual([entry])
  })

  it('[CORE-13] E2E-TAR-13 arquivar task com timer ligado fecha a sessão', async () => {
    const names = [
      'Ver curso de Rust',
      'Trocar lâmpada',
      'Ler artigo sobre CRDT',
      'Doar roupas',
      'Cancelar assinatura antiga',
      'Separar recibos'
    ]
    const ids: number[] = []
    for (const name of names) ids.push(await create(name))
    const lamp = ids[1]
    await mcp('timer', { action: 'start', task_id: lamp })

    const token = await confirmToken('bulk_update_tasks', { ids, archive: true })
    await mcp('bulk_update_tasks', { ids, archive: true, confirm_token: token })

    expect(query(`SELECT id FROM tasks WHERE id IN (${ids}) AND is_archived = 0`)).toEqual([])
    expect(openEntries(lamp)).toEqual([])
    const { running } = await mcp('timer', { action: 'status' })
    expect((running as Json[]).map((r) => r.id)).not.toContain(lamp)
    expectInvariants(...ids)
  })

  it('[CORE-05] E2E-TAR-14 não existe subtarefa de subtarefa', async () => {
    const created = await mcp('create_task', {
      name: 'Reformar o escritório',
      subtasks: [{ name: 'Pintar paredes' }]
    })
    const s = created.subtasks[0].id as number
    const neta = await call('create_task', { name: 'Comprar tinta', parent_task_id: s })
    expect(neta.body.code).toBe('validation')
    expect(query("SELECT id FROM tasks WHERE name = 'Comprar tinta'")).toEqual([])
  })

  it('E2E-TAR-26 update_task troca o pai da subtarefa, solta e recusa sem gravar', async () => {
    const epic = async (name: string, subtasks: string[]): Promise<[number, number[]]> => {
      const created = await mcp('create_task', {
        name,
        subtasks: subtasks.map((sub) => ({ name: sub }))
      })
      return [created.created, (created.subtasks as Json[]).map((s) => s.id as number)]
    }
    const subtaskIds = async (id: number): Promise<number[]> =>
      ((await mcp('get_task', { id })).subtasks as Json[]).map((s) => s.id as number)
    const summaries = (id: number): string[] =>
      query('SELECT summary FROM task_history WHERE task_id = ? ORDER BY id', [id]).map(
        (row) => row.summary as string
      )
    const [kitchen, [tile, sink]] = await epic('Reformar a cozinha', [
      'Trocar o piso',
      'Trocar a pia'
    ])
    const [bathroom, [shower]] = await epic('Reformar o banheiro', ['Trocar o chuveiro'])
    await mcp('task_sequence', { action: 'set', parent_task_id: kitchen, task_ids: [sink, tile] })

    await mcp('update_task', { id: sink, parent_task_id: bathroom })
    expect(await subtaskIds(kitchen)).toEqual([tile])
    expect(await subtaskIds(bathroom)).toEqual([shower, sink])
    expect(taskRow(sink).sequence).toBe(2)
    expect(summaries(sink)).toContain('Alterado: tarefa pai')
    expect(summaries(kitchen)).toContain(`Subtarefa retirada: #${sink} Trocar a pia`)
    expect(summaries(bathroom)).toContain(`Subtarefa recebida: #${sink} Trocar a pia`)

    for (const [args, code] of [
      [{ id: sink, parent_task_id: tile }, 'validation'],
      [{ id: sink, parent_task_id: sink }, 'validation'],
      [{ id: kitchen, parent_task_id: bathroom }, 'validation'],
      [{ id: sink, parent_task_id: 999999 }, 'not_found']
    ] as const) {
      const refused = await call('update_task', { ...args, name: 'Não pode gravar' })
      expect(refused.body.code).toBe(code)
    }
    expect(query("SELECT id FROM tasks WHERE name = 'Não pode gravar'")).toEqual([])
    expect(taskRow(sink).parent_task_id).toBe(bathroom)

    await mcp('update_task', { id: sink, parent_task_id: null })
    expect(taskRow(sink).parent_task_id).toBeNull()
    expect(await subtaskIds(bathroom)).toEqual([shower])
    expect(taskRow(sink).sequence).toBeNull()
  })

  describe('E2E-TAR-15 update_task recusado é atômico (time + status + nome)', () => {
    let teamReady: Promise<void> | null = null
    const ensureTeam = (): Promise<void> =>
      (teamReady ??= (async () => {
        const { workflow } = await mcp('write_workflow', {
          name: 'E2E entrada do Dev',
          graph: {
            nodes: [
              { id: 'inicio', type: 'inicio', position: { x: 0, y: 0 } },
              { id: 'eco', type: 'instrucao', position: { x: 280, y: 0 }, prompt: 'eco' },
              { id: 'fim', type: 'fim', position: { x: 560, y: 0 } }
            ],
            edges: [
              { id: 'a', source: 'inicio', target: 'eco' },
              { id: 'b', source: 'eco', target: 'fim' }
            ]
          }
        })
        const agent = await mcp('manage_agents', {
          kind: 'agent',
          action: 'create',
          fields: { name: 'Dev E2E', instructions: 'Corrige bugs.' }
        })
        const team = await mcp('manage_teams', {
          entity: 'team',
          action: 'create',
          fields: { default_model: 'Haiku 5.5', name: 'Dev' }
        })
        await mcp('manage_teams', {
          entity: 'member',
          action: 'create',
          team_id: team.id,
          fields: { role: 'Dev', responsibility: 'Corrige.', agent_id: agent.id }
        })
        await mcp('manage_teams', {
          entity: 'entry',
          action: 'set',
          team_id: team.id,
          entries: [{ workflow_id: workflow.id }]
        })
      })())

    const refusedUpdate = async (args: Json): Promise<Json> => {
      let result = await call('update_task', args)
      if (result.body.code === 'needs_confirmation') {
        result = await call('update_task', { ...args, confirm_token: result.body.confirm_token })
      }
      expect(result.isError).toBe(true)
      return result.body
    }
    const expectUntouched = async (id: number, name: string): Promise<void> => {
      expect(taskRow(id).team_id, 'team_id').toBeNull()
      expect(taskRow(id).name).toBe(name)
      expect((await mcp('workflow_runs', { action: 'list', task_id: id })).runs).toEqual([])
    }

    it('task bloqueada: o time não recebe a task', async () => {
      await ensureTeam()
      const d = await create('Reproduzir bug do checkout')
      const t = await create('Corrigir bug do checkout')
      await mcp('task_dependencies', { action: 'add', task_id: t, depends_on_id: d })
      await refusedUpdate({
        id: t,
        team: 'Dev',
        status: 'executando',
        name: 'Corrigir bug do checkout (urgente)'
      })
      await expectUntouched(t, 'Corrigir bug do checkout')
    })

    it('[CORE-11] status recusado pela pai bloqueada não deixa o time gravado', async () => {
      await ensureTeam()
      const d = await create('Liberar acesso ao gateway')
      const created = await mcp('create_task', {
        name: 'Migrar pagamentos',
        subtasks: [{ name: 'Trocar a chave do gateway' }]
      })
      const s = created.subtasks[0].id as number
      await mcp('task_dependencies', { action: 'add', task_id: created.created, depends_on_id: d })
      await refusedUpdate({
        id: s,
        team: 'Dev',
        status: 'finalizada',
        name: 'Trocar a chave do gateway (urgente)'
      })
      await expectUntouched(s, 'Trocar a chave do gateway')
    })
  })

  it('E2E-TAR-16 correção de tempo mantém o total e pede confirmação', async () => {
    const t = await create('Consultoria cliente Acme')
    await mcp('timer', { action: 'add_manual_time', task_id: t, minutes: 90 })
    await mcp('timer', { action: 'start', task_id: t })
    await mcp('timer', { action: 'stop', task_id: t })
    await mcp('timer', { action: 'add_manual_time', task_id: t, minutes: 45 })
    expectInvariants(t)

    const { entries } = await mcp('time_report', { scope: 'task_entries', task_id: t })
    const byDuration = (seconds: number): Json =>
      (entries as Json[]).find((e) => e.duration_seconds === seconds) as Json
    const ninety = byDuration(5400)
    const fortyFive = byDuration(2700)
    const end = new Date(Date.parse(ninety.start_time) + 60 * 60_000).toISOString()
    await mcp('time_entries', {
      action: 'update',
      entry_id: ninety.id,
      start: ninety.start_time,
      end
    })
    expect(query('SELECT duration_seconds FROM time_entries WHERE id = ?', [ninety.id])).toEqual([
      { duration_seconds: 3600 }
    ])
    expectInvariants(t)

    const deleteToken = await confirmToken('time_entries', {
      action: 'delete',
      entry_id: fortyFive.id
    })
    const swapped = await call('time_entries', {
      action: 'reset',
      task_id: t,
      confirm_token: deleteToken
    })
    expect(swapped.body.code).toBe('invalid_token')
    expect(query('SELECT id FROM time_entries WHERE id = ?', [fortyFive.id])).toHaveLength(1)
    expectInvariants(t)

    const token = await confirmToken('time_entries', { action: 'delete', entry_id: fortyFive.id })
    await mcp('time_entries', { action: 'delete', entry_id: fortyFive.id, confirm_token: token })
    expectInvariants(t)

    const resetToken = await confirmToken('time_entries', { action: 'reset', task_id: t })
    await mcp('time_entries', { action: 'reset', task_id: t, confirm_token: resetToken })
    expect(taskRow(t)).toMatchObject({ total_seconds: 0, is_running: 0 })
    expect(query('SELECT id FROM time_entries WHERE task_id = ?', [t])).toEqual([])
  })

  it('E2E-TAR-17 histórico de status registra toda mudança, por todo caminho e depois de reabrir', async () => {
    const t = await create('Preparar palestra da TDC')
    await mcp('update_task', { id: t, status: 'proximas' })
    await session('start', t)
    await mcp('bulk_update_tasks', { ids: [t], status: 'aguardando' })
    await restart()
    await session('start', t)
    await session('finish', t)

    expect(statusEvents(t)).toEqual([
      'null→inbox',
      'inbox→proximas',
      'proximas→executando',
      'executando→aguardando',
      'aguardando→executando',
      'executando→finalizada'
    ])
    const [last] = query(
      'SELECT changed_at FROM task_status_events WHERE task_id = ? ORDER BY id DESC LIMIT 1',
      [t]
    )
    expect(taskRow(t).status_changed_at).toBe(last.changed_at)
    const read = JSON.stringify(await mcp('task_history', { action: 'read', task_id: t }))
    expect(read).toContain('aguardando')
    expect(read).toContain('finalizada')
  })
})
