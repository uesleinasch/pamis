import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { describe, expect, it } from 'vitest'
import { box, drawingWindowReady, e2eApp, type Json } from './harness'

const app = e2eApp()
const { mcp, call, query, stop, start, sql, userData, dir } = app
const backups = join(dir, 'backups')

const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number
const sha = (file: string): string => createHash('sha256').update(readFileSync(file)).digest('hex')
const snapshots = (): string[] =>
  existsSync(backups) ? readdirSync(backups).filter((n) => /^\d{4}-\d{2}-\d{2}_\d{6}$/.test(n)) : []
let scratch = 0
const windowReady = async (): Promise<void> => {
  scratch ||= await create('Rascunho do e2e de backup')
  await drawingWindowReady(call, scratch)
}
const backup = async (): Promise<string> => {
  writeFileSync(join(userData, 'backup-config.json'), JSON.stringify({ folder: backups }))
  const before = new Set(snapshots())
  await mcp('integrations', { action: 'backup' })
  const created = snapshots().filter((n) => !before.has(n))
  expect(created).toHaveLength(1)
  // O nome do snapshot tem precisão de segundo.
  await sleep(1_100)
  return created[0]
}
const restoreByScript = async (name: string): Promise<void> => {
  await stop()
  const result = app.backupScript(['restore', name])
  expect(result.status, result.output).toBe(0)
  await start()
}

describe('Backup e restauração', () => {
  it('E2E-BKP-01 snapshot completo com o app em uso', async () => {
    await windowReady()
    for (const name of ['Casa', 'Trabalho', 'Estudos']) {
      await mcp('manage_structure', { entity: 'project', action: 'create', name })
    }
    const ids: number[] = []
    for (let i = 1; i <= 16; i++)
      ids.push(await create(`Tarefa de volume ${i}`, { project: 'Casa' }))
    const longNote = Array.from({ length: 200 }, (_, i) => `Linha ${i} da nota longa: ação.`).join(
      '\n\n'
    )
    const noted = await create('Nota longa do backup', { project: 'Trabalho' })
    await mcp('write_notes', { task_id: noted, markdown: longNote, mode: 'append' })
    const drawn = await create('Desenho do backup', { project: 'Estudos' })
    await mcp('write_drawing', { task_id: drawn, elements: [box('a', 0, 'Backup')] })
    const running = await create('Timer do backup')
    await mcp('work_session', { action: 'start', task_id: running })
    const [entryBefore] = query(
      'SELECT id, start_time FROM time_entries WHERE task_id = ? AND end_time IS NULL',
      [running]
    )
    await create('Recorrente do backup', {
      scheduled_date: '2026-12-14',
      recurrence: { type: 'weekly' }
    })
    const notebook = await mcp('manage_notebooks', {
      entity: 'notebook',
      action: 'create',
      name: 'Backup'
    })
    const section = await mcp('manage_notebooks', {
      entity: 'section',
      action: 'create',
      notebook_id: notebook.created,
      name: 'Seção'
    })
    const page = await mcp('create_page', { section_id: section.created, title: 'Página' })
    await mcp('write_drawing', { page_id: page.page_id, elements: [box('p', 0, 'Página')] })
    writeFileSync(join(userData, 'gcal-config.json'), '{"tokenEncrypted":false}')
    writeFileSync(join(userData, 'jira-config.json'), '{"tokenEncrypted":false}')
    const tasksNow = query('SELECT COUNT(*) AS n FROM tasks')[0].n

    const name = await backup()
    const snap = join(backups, name)
    const db = join(snap, 'ticktask.db')
    expect(query('PRAGMA integrity_check', [], db)).toEqual([{ integrity_check: 'ok' }])
    expect(query('SELECT COUNT(*) AS n FROM tasks', [], db)[0].n).toBe(tasksNow)
    expect(query('SELECT notes FROM tasks WHERE id = ?', [noted], db)).toEqual(
      query('SELECT notes FROM tasks WHERE id = ?', [noted])
    )
    for (const file of [`drawings/${drawn}.png`, `drawings/pages/${page.page_id}.png`]) {
      expect(sha(join(snap, file))).toBe(sha(join(userData, file)))
    }
    const manifest = readFileSync(join(snap, 'MANIFEST.txt'), 'utf8')
    const hashes = manifest.split('sha256:\n')[1].trim().split('\n')
    expect(hashes.length).toBeGreaterThan(3)
    for (const line of hashes) {
      const [hash, file] = line.split(/\s+\.\//)
      expect(sha(join(snap, file)), file).toBe(hash)
    }
    expect(existsSync(join(snap, 'gcal-config.json'))).toBe(false)
    expect(existsSync(join(snap, 'jira-config.json'))).toBe(false)
    expect(await mcp('server_info', {})).toMatchObject({ status: 'ok' })
    expect(
      query('SELECT id, start_time FROM time_entries WHERE task_id = ? AND end_time IS NULL', [
        running
      ])
    ).toEqual([entryBefore])
    await mcp('work_session', { action: 'pause', task_id: running, summary: 'fim do backup' })
  })

  it('E2E-BKP-03 restauração pelo script com o app fechado devolve o estado do snapshot', async () => {
    await windowReady()
    const a = await create('Declarar imposto de renda')
    await mcp('write_notes', { task_id: a, markdown: 'Recibos na pasta azul', mode: 'append' })
    await mcp('write_drawing', { task_id: a, elements: [box('ir', 0, 'IRPF')] })
    const b = await create('Renovar CNH')
    const name = await backup()

    const token = (await call('delete_tasks', { ids: [a] })).body.confirm_token
    await mcp('delete_tasks', { ids: [a], confirm_token: token })
    await mcp('update_task', { id: b, name: 'Renovar CNH (agendado)' })
    const c = await create('Trocar pneus')

    await restoreByScript(name)
    expect(await mcp('read_notes', { task_id: a })).toMatchObject({
      markdown: expect.stringContaining('Recibos na pasta azul')
    })
    const drawing = await app.classic('tools/call', {
      name: 'read_drawing',
      arguments: { task_id: a }
    })
    expect((drawing.content as Json[]).some((item) => item.type === 'image')).toBe(true)
    expect(query('SELECT name FROM tasks WHERE id = ?', [b])).toEqual([{ name: 'Renovar CNH' }])
    expect(query('SELECT id FROM tasks WHERE id = ?', [c])).toEqual([])

    const safety = readdirSync(userData).find((n) => n.startsWith('pre-restore-'))
    expect(safety).toBeDefined()
    const old = join(userData, safety!, 'ticktask.db')
    expect(query('SELECT id FROM tasks WHERE id IN (?, ?)', [a, c], old)).toEqual([{ id: c }])
  })

  it('[CORE-02] E2E-BKP-04 snapshot com timer ligado restaurado dias depois não conta em silêncio', async () => {
    const t = await create('Escrever proposta comercial')
    await mcp('work_session', { action: 'start', task_id: t })
    const name = await backup()
    await mcp('work_session', { action: 'pause', task_id: t, summary: 'proposta enviada' })
    await stop()
    sql(
      `UPDATE time_entries SET start_time = strftime('%Y-%m-%dT%H:%M:%fZ','now','-100 hours') WHERE task_id = ${t} AND end_time IS NULL`,
      join(backups, name, 'ticktask.db')
    )
    await restoreByScript(name)

    // Decisão: fecha no último sinal de vida e avisa no Feed o tempo cortado.
    expect(
      query('SELECT id FROM time_entries WHERE task_id = ? AND end_time IS NULL', [t])
    ).toEqual([])
    const { items } = await mcp('feed', { action: 'list' })
    expect((items as Json[]).some((item) => item.task_id === t)).toBe(true)
  })

  it('E2E-BKP-05 dois backups ao mesmo tempo: um passa, o outro recusa, a trava solta', async () => {
    const ids: number[] = []
    for (let i = 0; i < 200; i += 20) {
      ids.push(
        ...(await Promise.all(
          Array.from({ length: 20 }, (_, k) => create(`Volume do backup ${i + k}`))
        ))
      )
    }
    for (let i = 0; i < ids.length; i += 20) {
      await Promise.all(
        ids.slice(i, i + 20).map((id) =>
          mcp('write_notes', {
            task_id: id,
            markdown: `Nota ${id}: ${'texto de volume '.repeat(40)}`,
            mode: 'append'
          })
        )
      )
    }
    writeFileSync(join(userData, 'backup-config.json'), JSON.stringify({ folder: backups }))
    const before = new Set(snapshots())
    const results = await Promise.all([
      call('integrations', { action: 'backup' }),
      call('integrations', { action: 'backup' })
    ])
    expect(results.filter((r) => !r.isError)).toHaveLength(1)
    expect(results.find((r) => r.isError)?.body.message).toMatch(/já está em andamento/)
    const created = snapshots().filter((n) => !before.has(n))
    expect(created).toHaveLength(1)
    expect(query('PRAGMA integrity_check', [], join(backups, created[0], 'ticktask.db'))).toEqual([
      { integrity_check: 'ok' }
    ])
    await sleep(1_100)
    await backup()
  })
})
