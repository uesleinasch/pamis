import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { beforeAll, describe, expect, it } from 'vitest'
import { api, linear, tempDir, toolReplies } from './fixtures'
import { e2eApp, until, type Json } from './harness'

const app = e2eApp()
const { mcp, call } = app

const chamar = (tool: string, args: Json): string => `CHAMAR ${tool} ${JSON.stringify(args)}`
const findings = (args: Json): Promise<Json> => mcp('task_findings', args)
const refused = async (args: Json): Promise<string> => {
  const { isError, body } = await call('task_findings', args)
  expect(isError, JSON.stringify(body)).toBe(true)
  return String(body.message)
}
const create = async (name: string, extra: Json = {}): Promise<number> =>
  (await mcp('create_task', { name, ...extra })).created as number

function folder(content: string): string {
  const dir = tempDir()
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/csv.ts'), content)
  return dir
}

describe('Achados da task pai', () => {
  const main = folder('um\n')
  const tree = folder('dois\n')
  let parent = 0
  let left = 0
  let right = 0

  const context = (): string => {
    const { code, stdout } = app.hook({
      hook_event_name: 'SubagentStart',
      session_id: 'sessao-achados',
      cwd: main,
      agent_id: 'a1b2c3d4e5f6',
      agent_type: 'Explore'
    })
    expect(code).toBe(0)
    return JSON.parse(stdout).hookSpecificOutput.additionalContext
  }

  beforeAll(async () => {
    parent = await create('Exportações', { working_dir: main })
    left = await create('Exportar CSV', { parent_task_id: parent, working_dir: main })
    right = await create('Importar CSV', { parent_task_id: parent, working_dir: main })
    await mcp('update_task', { id: right, worktree_dir: tree })
    await mcp('work_session', {
      action: 'start',
      task_id: left,
      session_id: 'sessao-achados',
      timer: false
    })
  })

  it('sem achado, o subagente recebe como gravar, com o nome dele', () => {
    const text = context()
    expect(text).toContain(`task_findings action=add task_id=${left} agent="Explore-c3d4e5f6"`)
    expect(text).not.toContain('## Achados')
    expect(text.length).toBeLessThanOrEqual(2500)
  })

  it('o comando que o contexto ensina grava de verdade, sem executar o texto', async () => {
    const line = context().match(/^Sem MCP: (.*)$/m)![1]
    const args = line
      .replace('"<arquivo>"', 'src/csv.ts')
      .replace('"<uma frase>"', `'O nome vem de $(touch x) \`y\`; "literal"'`)
    const out = execFileSync('sh', ['-c', args], { cwd: main, encoding: 'utf8' })
    const [, id] = out.match(/^Achado #(\d+) gravado na task #\d+\.\n$/)!
    const saved = await findings({ action: 'get', task_id: right, id: Number(id) })
    expect(saved).toMatchObject({
      task_id: parent,
      source_task_id: left,
      agent: 'Explore-c3d4e5f6',
      text: 'O nome vem de $(touch x) `y`; "literal"'
    })
    expect(existsSync(join(main, 'x'))).toBe(false)
    const { entries } = await mcp('task_history', { action: 'read', task_id: parent })
    expect(entries[0]).toMatchObject({
      kind: 'operation',
      summary: `Achado #${id}: ${saved.text} (src/csv.ts)`
    })
    const [{ user_version }] = app.query('PRAGMA user_version')
    expect(user_version).toBe(12)
  })

  it('cada worktree vê a situação pela própria pasta, e conferir de novo recupera', async () => {
    const { id } = await findings({
      action: 'add',
      task_id: left,
      agent: 'ana',
      text: 'O separador vem do locale',
      files: [join(main, 'src/csv.ts')]
    })
    const status = async (task_id: number): Promise<string> =>
      (await findings({ action: 'get', task_id, id })).status
    expect(await status(left)).toBe('não conferido')
    expect(await status(right)).toBe('conferir de novo')

    const again = await findings({
      action: 'add',
      task_id: right,
      agent: 'bia',
      text: 'o separador vem do  locale.',
      files: ['src/csv.ts']
    })
    expect(again).toMatchObject({ id, created: false, status: 'conferir de novo' })

    const confirm = { action: 'confirm', id }
    expect(await refused({ ...confirm, task_id: left, agent: 'Ana', kind: 'checked' })).toContain(
      'outro agente'
    )
    expect(await refused({ ...confirm, task_id: left, agent: 'bia', kind: 'proved' })).toContain(
      'proof'
    )
    const checked = await findings({ ...confirm, task_id: right, agent: 'bia', kind: 'checked' })
    expect(checked.status).toBe('conferido')
    expect(await status(left)).toBe('conferir de novo')
    const proof = 'npx vitest run csv: 3 ok'
    await findings({ ...confirm, task_id: left, agent: 'ana', kind: 'proved', proof })
    expect(await status(left)).toBe('comprovado')
    expect(await status(right)).toBe('conferido')

    const { capsule } = await mcp('task_capsule', { task_id: right })
    expect(capsule).toContain(`- #${id} [conferido] O separador vem do locale (src/csv.ts)`)
    const text = context()
    expect(text).toContain(`- #${id} [comprovado] O separador vem do locale (src/csv.ts)`)
    expect(text.length).toBeLessThanOrEqual(2500)

    const list = await findings({ action: 'list', task_id: left, file: join(main, 'src/csv.ts') })
    expect(list.findings[0]).toMatchObject({ id, status: 'comprovado' })
    const none = await findings({ action: 'list', task_id: left, file: 'src/outro.ts' })
    expect(none).toMatchObject({ total: 0, findings: [] })

    await findings({
      ...confirm,
      task_id: left,
      agent: 'caio',
      kind: 'contradicted',
      proof: 'csv.ts:1 usa vírgula fixa'
    })
    expect((await mcp('task_capsule', { task_id: right })).capsule).not.toContain(`#${id} [`)
    expect(context()).not.toContain(`#${id} [`)
    expect((await findings({ action: 'get', task_id: left, id })).checks).toHaveLength(3)
  })

  it('recusa sem gravar: sem arquivo, fora da pasta, acima do teto e achado de outra task', async () => {
    const other = await create('Outra', { working_dir: main })
    const before = (await findings({ action: 'list', task_id: left })).total
    const base = { action: 'add', task_id: left, agent: 'ana', text: 'x', files: ['src/csv.ts'] }
    expect(await refused({ ...base, files: [] })).toContain('ao menos um arquivo')
    expect(await refused({ ...base, files: ['../fora.ts'] })).toContain('fora da pasta')
    await refused({ ...base, files: Array(6).fill('src/csv.ts') })
    await refused({ ...base, text: 'x'.repeat(241) })
    await refused({ ...base, text: ' ' })
    await refused({ ...base, snippet: 'x'.repeat(301) })
    const { id } = await findings({ ...base, task_id: other })
    expect(await refused({ action: 'get', task_id: left, id })).toContain('não existe na task')
    expect((await findings({ action: 'list', task_id: left })).total).toBe(before)
  })

  it('dois agentes gravando ao mesmo tempo não perdem nenhum achado', async () => {
    const each = 25
    const jobs = [
      [left, 'ana'],
      [right, 'bia']
    ].flatMap(([task_id, agent]) =>
      Array.from({ length: each }, (_, index) =>
        findings({
          action: 'add',
          task_id,
          agent,
          text: `Descoberta ${index} de ${agent}`,
          files: ['src/csv.ts']
        })
      )
    )
    const saved = await Promise.all(jobs)
    expect(saved.every((item) => item.created)).toBe(true)
    expect(new Set(saved.map((item) => item.id)).size).toBe(each * 2)
    const rows = app.query(
      "SELECT agent, COUNT(DISTINCT text) AS n FROM task_findings WHERE task_id = ? AND text LIKE 'Descoberta%' GROUP BY agent ORDER BY agent",
      [parent]
    )
    expect(rows).toEqual([
      { agent: 'ana', n: each },
      { agent: 'bia', n: each }
    ])
    const text = context()
    expect(text).toContain(`task_findings action=list task_id=${left}`)
    expect(text.length).toBeLessThanOrEqual(2500)
    expect((await mcp('task_capsule', { task_id: left })).capsule.length).toBeLessThanOrEqual(6000)
  })

  it('duas irmãs abertas na sessão: o subagente recebe a lista e os achados da pai', async () => {
    await mcp('work_session', {
      action: 'start',
      task_id: right,
      session_id: 'sessao-achados',
      timer: false
    })
    const text = context()
    expect(text).toContain(`- #${right} Importar CSV (executando)`)
    expect(text).toContain('## Achados')
    expect(text).toContain(`task_findings action=add task_id=${parent}`)
    expect(text.length).toBeLessThanOrEqual(2500)
  })

  it('passo de workflow lê e grava, como em task_history', async () => {
    const wf = api(app.mcp, app.fail)
    const lines = [
      chamar('task_findings', {
        action: 'add',
        task_id: left,
        agent: 'passo',
        text: 'Do passo',
        files: ['src/csv.ts']
      }),
      chamar('task_findings', { action: 'list', task_id: left })
    ]
    const run = await wf.run(await wf.write('Passo com achado', linear(lines.join('\n'))))
    const out = toolReplies((await app.waitRun(run, 'ok')).output)
    expect(out.map((reply) => reply.ok)).toEqual([true, true])
  })

  it('pai finalizada: o índice some e os achados continuam', async () => {
    await mcp('work_session', { action: 'finish', task_id: parent, summary: 'fim' })
    expect((await mcp('task_capsule', { task_id: left })).capsule).not.toContain('## Achados')
    expect((await findings({ action: 'list', task_id: left })).total).toBeGreaterThan(50)
  })

  describe('comando finding', () => {
    const ok = (): string[] => [
      '--task',
      String(left),
      '--agent',
      'shell',
      '--file',
      'src/csv.ts',
      'Pelo shell'
    ]
    const failsWith = (run: ReturnType<typeof app.finding>, reason: string | RegExp): void => {
      expect(run).toMatchObject({ code: 1, stdout: '' })
      expect(run.stderr).toMatch(/^Achado não gravado: /)
      expect(run.stderr).toMatch(reason)
    }

    it('grava uma vez e, repetido, diz que já existe', () => {
      expect(app.finding(ok())).toMatchObject({ code: 0, stderr: '' })
      expect(app.finding(ok()).stdout).toMatch(/^Já existe um achado igual: #\d+/)
    })

    it('argumento, task, passo e configuração errados falham com motivo', () => {
      failsWith(app.finding([]), /Uso: mcp-bridge\.js finding/)
      failsWith(app.finding(['--task', '999999', ...ok().slice(2)]), 'Task 999999 não existe')
      failsWith(app.finding(ok(), { PAMIS_STEP: '1' }), 'passo de workflow')
      const file = join(app.userData, 'mcp-config.json')
      const original = readFileSync(file, 'utf8')
      try {
        for (const [patch, reason] of [
          [{ enabled: false }, 'desligado'],
          [{ token: 'f'.repeat(64) }, 'token']
        ] as const) {
          writeFileSync(file, JSON.stringify({ ...JSON.parse(original), ...patch }))
          failsWith(app.finding(ok()), reason)
        }
      } finally {
        writeFileSync(file, original)
      }
    })

    it('app travado: falha no prazo', async () => {
      const pid = app.pid()
      try {
        process.kill(pid, 'SIGSTOP')
        const run = app.finding(ok())
        failsWith(run, 'não respondeu a tempo')
        expect(run.ms).toBeLessThan(8_000)
      } finally {
        process.kill(pid, 'SIGCONT')
      }
      await until('o MCP depois do SIGCONT', () => mcp('server_info', {}))
    })

    it('app fechado: falha na hora e não abre a Pamis', async () => {
      await app.stop()
      const opened = join(app.dir, 'aberta-pelo-finding')
      const launcher = join(app.dir, 'NaoAbrir.AppImage')
      writeFileSync(launcher, `#!/bin/sh\ntouch "${opened}"\n`)
      chmodSync(launcher, 0o755)
      failsWith(app.finding(ok(), { APPIMAGE: launcher }), 'fechada')
      await sleep(500)
      expect(existsSync(opened)).toBe(false)
    })
  })
})
