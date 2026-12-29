import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { e2eApp, until, type Json } from './harness'

const app = e2eApp()
const { mcp, call, query, stop, start, home, userData } = app

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const taskRow = (id: number): Json => query('SELECT * FROM tasks WHERE id = ?', [id])[0]

// Recusa do schema (zod) pode vir como resultado de erro da tool ou como erro JSON-RPC.
async function refusal(name: string, args: Json): Promise<string> {
  try {
    const result = await call(name, args)
    expect(result.isError, JSON.stringify(result.body)).toBe(true)
    return String(result.body.code ?? result.body.message ?? JSON.stringify(result.body))
  } catch (error) {
    return (error as Error).message
  }
}

function occupy(port: number): Promise<Server> {
  return new Promise((done, fail) => {
    const server = createServer((socket) => socket.destroy())
    server.once('error', fail)
    server.listen(port, '127.0.0.1', () => done(server))
  })
}
const release = (server: Server): Promise<void> => new Promise((done) => server.close(() => done()))

describe('Servidor MCP', () => {
  it('E2E-MCP-01 sem o token certo nada é lido nem escrito', async () => {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'create_task', arguments: { name: 'Não devia existir' } }
    })
    const swapped = app.token.replace(/[a-f]/, (c) => c.toUpperCase())
    for (const route of ['/mcp', '/mcp/code']) {
      for (const authorization of [undefined, 'Bearer token-errado', `Bearer ${swapped}`]) {
        const res = await fetch(`http://127.0.0.1:${app.port()}${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            ...(authorization ? { Authorization: authorization } : {})
          },
          body
        })
        expect(res.status, `${route} ${authorization}`).toBe(401)
      }
    }
    expect((await mcp('search_tasks', { search: 'Não devia existir' })).tasks).toEqual([])
  })

  it('E2E-MCP-02 confirm_token vale para a operação exata, uma vez', async () => {
    const created = await mcp('create_task', {
      name: 'Rascunho antigo 1',
      subtasks: [{ name: 'Anexo' }]
    })
    const a = created.created as number
    const anexo = created.subtasks[0].id as number
    const b = await create('Rascunho antigo 2')

    const preview = await call('delete_tasks', { ids: [a] })
    expect(preview.body.code).toBe('needs_confirmation')
    expect(preview.body.preview).toMatchObject([{ id: a, subtasks: 1 }])
    const t1 = preview.body.confirm_token as string
    expect(taskRow(a)).toBeDefined()

    const wider = await call('delete_tasks', { ids: [a, b], confirm_token: t1 })
    expect(wider.body.code).toBe('invalid_token')
    // Uso único (docs/mcp-server.md): a tentativa com outra operação já descarta o token.
    const burned = await call('delete_tasks', { ids: [a], confirm_token: t1 })
    expect(burned.body.code).toBe('invalid_token')
    expect([taskRow(a), taskRow(b)].every(Boolean)).toBe(true)

    const t2 = (await call('delete_tasks', { ids: [a] })).body.confirm_token as string
    const other = await call('delete_tasks', { ids: [b], confirm_token: t2 })
    expect(other.body.code).toBe('invalid_token')
    const t3 = (await call('delete_tasks', { ids: [a] })).body.confirm_token as string
    await mcp('delete_tasks', { ids: [a], confirm_token: t3 })
    expect(query(`SELECT id FROM tasks WHERE id IN (${a}, ${anexo})`)).toEqual([])
    const again = await call('delete_tasks', { ids: [a], confirm_token: t3 })
    expect(['invalid_token', 'not_found']).toContain(again.body.code)
    expect(taskRow(b)).toBeDefined()
  })

  it('E2E-MCP-03 mudança em massa: limite, confirmação e recusa parcial declarada', async () => {
    await mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Mudança de apartamento'
    })
    const names = [
      'Contratar frete',
      'Encaixotar cozinha',
      'Desligar internet',
      'Trocar endereço no banco',
      'Limpar o apartamento novo',
      'Montar os móveis',
      'Avisar o condomínio'
    ]
    const ids: number[] = []
    for (const name of names) ids.push(await create(name, { project: 'Mudança de apartamento' }))
    const caixas = await create('Comprar caixas')
    const blocked = ids[1]
    await mcp('task_dependencies', { action: 'add', task_id: blocked, depends_on_id: caixas })

    const five = ids.filter((id) => id !== blocked).slice(0, 5)
    await mcp('bulk_update_tasks', { ids: five, status: 'proximas' })
    expect(five.map((id) => taskRow(id).status)).toEqual(Array(5).fill('proximas'))

    const ask = await call('bulk_update_tasks', { ids, status: 'executando' })
    expect(ask.body.code).toBe('needs_confirmation')
    expect(ids.filter((id) => taskRow(id).status === 'executando')).toEqual([])

    const done = await mcp('bulk_update_tasks', {
      ids,
      status: 'executando',
      confirm_token: ask.body.confirm_token
    })
    expect((done.status_refused as Json[]).map((r) => r.id)).toEqual([blocked])
    expect(ids.filter((id) => taskRow(id).status === 'executando')).toHaveLength(6)
    expect(taskRow(blocked).status).toBe('inbox')
    expect(ids.map((id) => taskRow(id).is_running)).toEqual(Array(7).fill(0))
  })

  it('E2E-MCP-04 toda escrita do MCP deixa rastro no histórico da task', async () => {
    const t = await create('Planejar viagem a Floripa')
    await mcp('update_task', { id: t, due_date: '2026-12-20' })
    await mcp('write_notes', { task_id: t, markdown: '## Roteiro\n- Praia Mole', mode: 'append' })
    await create('Reservar pousada', { parent_task_id: t })
    await mcp('work_session', {
      action: 'start',
      task_id: t,
      session_id: 'sessao-e2e-1',
      git_branch: 'feature/viagem'
    })
    await mcp('task_history', {
      action: 'add',
      task_id: t,
      kind: 'checkpoint',
      summary: 'roteiro esboçado'
    })
    await mcp('work_session', { action: 'pause', task_id: t, summary: 'parei na pousada' })

    const rows = query(
      'SELECT kind, origin, summary FROM task_history WHERE task_id = ? ORDER BY id',
      [t]
    )
    const operations = rows.filter((r) => r.kind === 'operation')
    expect(operations.every((r) => r.origin === 'mcp')).toBe(true)
    expect(operations.length).toBeGreaterThanOrEqual(3)
    expect(rows.filter((r) => r.kind === 'checkpoint').map((r) => r.summary)).toEqual([
      'roteiro esboçado',
      'parei na pousada'
    ])
    const keys = rows.map((r) => `${r.kind}|${r.summary}`)
    expect(new Set(keys).size).toBe(keys.length)

    const read = await mcp('task_history', { action: 'read', task_id: t })
    const text = JSON.stringify(read)
    expect(text.indexOf('parei na pousada')).toBeLessThan(text.indexOf('roteiro esboçado'))
    expect(text).toContain('executando')

    const again = await mcp('work_session', { action: 'start', task_id: t })
    expect(again.previous_session?.session_id).toBe('sessao-e2e-1')
    expect(again.git_branch).toBe('feature/viagem')
  })

  it('checkpoint com arquivos e decisões: grava, devolve e marca na cápsula o que mudou', async () => {
    const dir = join(home, 'projeto-checkpoint')
    mkdirSync(join(dir, 'src'), { recursive: true })
    writeFileSync(join(dir, 'src/a.ts'), 'um\n')
    writeFileSync(join(dir, 'src/b.ts'), 'dois\n')
    const hash = (path: string): string =>
      execFileSync('git', ['hash-object', '--no-filters', join(dir, path)])
        .toString()
        .trim()
    const t = await create('Checkpoint com arquivos', { working_dir: dir })
    const count = (): number =>
      query('SELECT COUNT(*) AS n FROM task_history WHERE task_id = ?', [t])[0].n as number

    await mcp('task_history', {
      action: 'add',
      task_id: t,
      summary: 'metade',
      files: [
        { path: join(dir, 'src/a.ts'), why: 'falta o teste', version: 'inventada' },
        { path: 'src/b.ts' },
        { path: ' ' }
      ],
      decisions: ['Só UTF-8', '']
    })
    const saved = {
      files: [
        { path: 'src/a.ts', why: 'falta o teste', version: hash('src/a.ts') },
        { path: 'src/b.ts', version: hash('src/b.ts') }
      ],
      decisions: ['Só UTF-8']
    }
    const read = await mcp('task_history', { action: 'read', task_id: t })
    expect(read.last_checkpoint).toMatchObject(saved)
    expect(read.entries[0]).toMatchObject(saved)

    const started = await mcp('work_session', { action: 'start', task_id: t })
    expect(started.last_checkpoint).toMatchObject(saved)
    const row = taskRow(t)
    const entries = count()
    for (const [name, args] of [
      ['task_history', { action: 'add' }],
      ['work_session', { action: 'pause', waiting_for: 'Ana' }],
      ['work_session', { action: 'finish' }]
    ] as [string, Json][]) {
      const refused = await call(name, {
        ...args,
        task_id: t,
        summary: 'não grava',
        git_branch: 'feature/nao-grava',
        files: [{ path: 'src/a.ts' }, { path: '../fora.ts' }]
      })
      expect(refused.body).toMatchObject({ code: 'validation' })
      expect(refused.body.message).toContain('fora da pasta de trabalho')
      for (const over of [
        { files: Array(11).fill({ path: 'a' }) },
        { files: [{ path: 'a'.repeat(301) }] },
        { files: [{ path: 'a', why: 'a'.repeat(161) }] },
        { decisions: Array(6).fill('a') },
        { decisions: ['a'.repeat(241)] }
      ]) {
        await refusal(name, { ...args, task_id: t, summary: 'não grava', ...over })
      }
    }
    expect(taskRow(t)).toEqual(row)
    expect(row).toMatchObject({ status: 'executando', is_running: 1 })
    expect(count()).toBe(entries)

    await mcp('work_session', {
      action: 'pause',
      task_id: t,
      summary: 'parei',
      decisions: ['Uma linha por task']
    })
    writeFileSync(join(dir, 'src/a.ts'), 'outro\n')
    rmSync(join(dir, 'src/b.ts'))
    const { capsule } = await mcp('task_capsule', { task_id: t })
    expect(capsule).toContain(
      '- src/a.ts (mudou depois): falta o teste\n- src/b.ts (não existe mais)'
    )
    expect(capsule).toContain('- Uma linha por task')
    expect(capsule).not.toContain('Só UTF-8')
  })

  it('E2E-MCP-07 ponte stdio: rota fixada no initialize e nome do cliente no Feed', async () => {
    const configFile = join(userData, 'mcp-config.json')
    const original = readFileSync(configFile, 'utf8')
    const first = app.bridge()
    try {
      await first.initialize('claude-code')
      expect(await first.toolNames()).toContain('create_task')

      const sent = await first.request('tools/call', {
        name: 'notify',
        arguments: { title: 'Build terminou', body: '3 min' }
      })
      const { feed_item_id: itemId } = JSON.parse(sent.result.content[0].text)
      const [item] = query('SELECT origin, sub_origin FROM feed_items WHERE id = ?', [itemId])
      expect(item).toEqual({ origin: 'mcp', sub_origin: 'Claude Code' })

      writeFileSync(configFile, JSON.stringify({ ...JSON.parse(original), codeMode: true }))
      expect(await first.toolNames()).toContain('create_task')

      const second = app.bridge()
      try {
        await second.initialize('claude-code')
        expect((await second.toolNames()).sort()).toEqual([
          'api_search',
          'execute',
          'execute_write'
        ])
      } finally {
        second.close()
      }
    } finally {
      first.close()
      writeFileSync(configFile, original)
    }
  })

  it('[CORE-21] E2E-MCP-08 ponte com o app travado responde erro em tempo limitado', async () => {
    const bridge = app.bridge()
    const pid = app.pid()
    try {
      await bridge.initialize('claude-code')
      process.kill(pid, 'SIGSTOP')
      const frame = await bridge.request(
        'tools/call',
        { name: 'server_info', arguments: {} },
        35_000
      )
      expect(frame.error ?? frame.result?.isError).toBeTruthy()
    } finally {
      process.kill(pid, 'SIGCONT')
      bridge.close()
    }
    await until('o MCP depois do SIGCONT', () => mcp('server_info', {}))
  }, 60_000)

  it('E2E-MCP-09 pasta e comando perigosos são recusados antes de gravar', async () => {
    const site = join(home, 'projetos', 'site')
    mkdirSync(site, { recursive: true })
    for (const workingDir of ['~/.ssh', join(home, '.ssh'), '/etc']) {
      expect(
        await refusal('create_task', { name: 'Limpar repo', working_dir: workingDir })
      ).toMatch(/validation|Input validation/)
    }
    const t = await create('Limpar repo', { working_dir: site })
    expect(
      await refusal('update_task', { id: t, working_dir: join(home, 'projetos', '..', '.config') })
    ).toMatch(/validation|Input validation/)
    expect(
      await refusal('update_task', {
        id: t,
        start_command: 'git reset --hard && rm -rf node_modules'
      })
    ).toMatch(/validation|Input validation/)
    await mcp('update_task', { id: t, start_command: 'npm run dev' })

    expect(query("SELECT COUNT(*) AS n FROM tasks WHERE name = 'Limpar repo'")[0].n).toBe(1)
    expect(taskRow(t)).toMatchObject({ working_dir: site, start_command: 'npm run dev' })
  })

  it('E2E-MCP-10 porta ocupada por pouco tempo: o MCP sobe sozinho', async () => {
    await stop()
    const blocker = await occupy(app.port())
    setTimeout(() => void release(blocker), 2_000)
    const began = Date.now()
    await start()
    expect(Date.now() - began).toBeLessThan(15_000)
  }, 60_000)

  it('E2E-MCP-10 porta ocupada até o fim das tentativas: app vivo e um aviso no Feed', async () => {
    await stop()
    const blocker = await occupy(app.port())
    const raw = app.spawnRaw()
    let died = false
    void raw.exited.then(() => (died = true))
    await sleep(20_000)
    expect(died, raw.log()).toBe(false)
    await release(blocker)
    await sleep(5_000)
    expect(died, raw.log()).toBe(false)
    raw.kill('SIGTERM')
    await raw.exited
    await start()
    expect(
      query('SELECT COUNT(*) AS n FROM feed_items WHERE body LIKE ?', [`%${app.port()}%`])[0].n
    ).toBe(1)
  }, 90_000)
})
