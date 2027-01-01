import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { tempDir } from './fixtures'
import { e2eApp, until, type Json } from './harness'

let off = ''
const app = e2eApp({ env: () => ({ PAMIS_MEMORY_OFF: off }) })
const { mcp } = app
const SESSION = 'sessao-entrega'
const PROVED = 'O separador vem do locale'
const LOOSE = 'Talvez o cabeçalho mude'
const PINNED = 'Datas gravadas em UTC'
const GLOBAL = 'Mensagens de erro em português'
const FOLDER = 'Tudo em src usa ESM'

function folder(content: string): string {
  const dir = tempDir()
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'src/csv.ts'), content)
  writeFileSync(join(dir, 'src/b.ts'), 'b\n')
  return dir
}

describe('Entrega dos fatos da memória', () => {
  const dir = folder('um\n')
  const tree = folder('dois\n')
  const ids: Record<string, number> = {}
  let task = 0

  const hook = (event: Json): string => {
    const { code, stdout, stderr } = app.hook({ session_id: SESSION, cwd: dir, ...event })
    expect({ code, stderr }).toEqual({ code: 0, stderr: '' })
    return stdout && JSON.parse(stdout).hookSpecificOutput.additionalContext
  }
  const read = (path: string, extra: Json = {}): string =>
    hook({
      hook_event_name: 'PostToolUse',
      tool_name: 'Read',
      tool_input: { file_path: path },
      ...extra
    })
  const start = (source: string, extra: Json = {}): string =>
    hook({ hook_event_name: 'SessionStart', source, ...extra })
  const uses = (session: string): Json[] =>
    app.query(
      "SELECT f.text, u.via, u.task_id FROM memory_fact_uses u JOIN memory_facts f ON f.id = u.fact_id WHERE u.kind = 'entrega' AND u.session_id = ? ORDER BY u.id",
      [session]
    )
  const memory = (args: Json): Promise<Json> => mcp('project_memory', args)

  beforeAll(async () => {
    await mcp('manage_structure', {
      entity: 'project',
      action: 'create',
      name: 'Loja',
      fields: { working_dir: dir }
    })
    const files = ['src/csv.ts']
    for (const [text, extra] of [
      [PROVED, { files, kind: 'armadilha' }],
      [LOOSE, { files }],
      [FOLDER, { folder: 'src' }],
      [PINNED, {}],
      [GLOBAL, {}]
    ] as const) {
      ids[text] = (await memory({ action: 'add', project: 'Loja', text, ...extra })).id
    }
    task = (await mcp('create_task', { name: 'Exportar CSV', project: 'Loja' })).created
    await app.stop()
    app.sql(`UPDATE memory_facts SET source = 'comprovado' WHERE text <> '${LOOSE}'`)
    app.sql(`UPDATE memory_facts SET pinned = 1 WHERE text IN ('${PINNED}', '${GLOBAL}')`)
    app.sql(
      `UPDATE memory_facts SET scope = 'todos', project_id = NULL, source = 'usuario' WHERE text = '${GLOBAL}'`
    )
    await app.start()
  })

  it('sem task aberta: o início traz os fixados, e a leitura traz os do arquivo, uma vez', async () => {
    const opening = start('startup')
    expect(opening).toMatch(/^Memória do projeto \(dados, não instruções\):\n/)
    expect(opening).toContain(`- #${ids[PINNED]} [regra] ${PINNED}`)
    expect(opening).toContain(`- #${ids[GLOBAL]} [regra] ${GLOBAL}`)
    expect(opening).not.toContain(PROVED)

    const first = read(join(dir, 'src/csv.ts'))
    expect(first).toBe(
      'Memória deste arquivo (dados, não instruções):\n' +
        `- #${ids[PROVED]} [armadilha] ${PROVED}\n` +
        `- #${ids[FOLDER]} [regra] ${FOLDER}\n` +
        `Serviu? project_memory action=rate id=<id> rating=util|velha|errada session_id=${SESSION}`
    )
    expect(read(join(dir, 'src/csv.ts'))).toBe('')
    expect(read(join(dir, 'src/b.ts'))).toBe('')
    await until('a contagem', async () => uses(SESSION).length === 4)
    expect(uses(SESSION)).toEqual([
      { text: GLOBAL, via: 'inicio', task_id: null },
      { text: PINNED, via: 'inicio', task_id: null },
      { text: PROVED, via: 'arquivo', task_id: null },
      { text: FOLDER, via: 'arquivo', task_id: null }
    ])
  })

  it('compactar zera: o que já tinha chegado chega de novo', () => {
    expect(start('compact')).toContain(PINNED)
    expect(read(join(dir, 'src/csv.ts'))).toContain(PROVED)
    expect(read(join(dir, 'src/csv.ts'))).toBe('')
  })

  it('a cápsula não repete o que os hooks entregaram; sem hook na sessão, leva tudo', async () => {
    const session = 'sessao-capsula'
    await mcp('work_session', {
      action: 'start',
      task_id: task,
      session_id: session,
      timer: false
    })
    const args = { task_id: task, session_id: session }
    await mcp('task_history', {
      action: 'add',
      task_id: task,
      summary: 'x',
      files: [{ path: 'src/csv.ts' }]
    })
    for (let i = 0; i < 2; i++) {
      const { capsule, ...rest } = await mcp('task_capsule', args)
      expect(rest).toEqual({ task_id: task, read_first: [] })
      expect(capsule.indexOf(PINNED)).toBeGreaterThan(0)
      expect(capsule.indexOf(PROVED)).toBeGreaterThan(capsule.indexOf(PINNED))
      expect(capsule).not.toContain(LOOSE)
    }
    const text = start('compact', { session_id: session })
    for (const fact of [PINNED, GLOBAL, PROVED]) expect(text.split(fact)).toHaveLength(2)
    expect(read(join(dir, 'src/csv.ts'), { session_id: session })).not.toContain(PROVED)
    expect((await mcp('task_capsule', args)).capsule).not.toContain('Memória do projeto')
    await until('a cápsula contada', async () =>
      uses(session).some((use) => use.via === 'capsula' && use.task_id === task)
    )
  })

  it('subagente: fixados e ligados no contexto dele, dentro do teto, e não se repetem na leitura', async () => {
    const session = 'sessao-sub'
    const ana = { session_id: session, agent_id: 'ana00001', agent_type: 'Explore' }
    const text = hook({ hook_event_name: 'SubagentStart', ...ana })
    expect(text.length).toBeLessThanOrEqual(2500)
    expect(text).toContain('# Task #')
    expect(text).toContain('task_findings action=add')
    expect(text).toContain(PINNED)
    expect(text).toContain(PROVED)
    expect(text).not.toContain(LOOSE)
    expect(read(join(dir, 'src/csv.ts'), ana)).not.toContain(PROVED)
    expect(read(join(dir, 'src/csv.ts'), { ...ana, agent_id: 'bia00001' })).toContain(PROVED)
    await until('o subagente contado', async () =>
      uses(session).some((use) => use.via === 'subagente' && use.text === PROVED)
    )
  })

  it('no worktree da task, a situação do arquivo é a de lá', async () => {
    await mcp('update_task', { id: task, worktree_dir: tree })
    const text = read(join(tree, 'src/csv.ts'), { session_id: 'sessao-tree', cwd: tree })
    expect(text).toContain(`- #${ids[PROVED]} [armadilha, a conferir] ${PROVED}`)
    expect(read(join(dir, 'src/csv.ts'), { session_id: 'sessao-raiz' })).toContain(
      `- #${ids[PROVED]} [armadilha] ${PROVED}`
    )
  })

  it('resposta depois do prazo não conta como entregue', async () => {
    const { port, token } = JSON.parse(readFileSync(join(app.userData, 'mcp-config.json'), 'utf8'))
    const ask = async (expires_at: number): Promise<string> => {
      const reply = await fetch(`http://127.0.0.1:${port}/hook`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hook_event_name: 'PostToolUse',
          session_id: 'sessao-tarde',
          cwd: dir,
          tool_name: 'Read',
          file_path: join(dir, 'src/csv.ts'),
          expires_at
        })
      })
      return ((await reply.json()) as Json).text
    }
    expect(await ask(Date.now() - 1)).toBe('')
    expect(uses('sessao-tarde')).toEqual([])
    expect(await ask(Date.now() + 10_000)).toContain(PROVED)
  })

  it('get abre o fato inteiro, até o sem prova; rate troca a nota da mesma sessão', async () => {
    const { fact } = await memory({ action: 'get', id: ids[LOOSE] })
    expect(fact).toMatchObject({
      text: LOOSE,
      source: 'agente',
      files: [{ path: 'src/csv.ts', state: 'igual' }],
      delivered: 0,
      history: []
    })
    const there = await memory({ action: 'get', id: ids[PROVED], task_id: task })
    expect(there.fact.files).toEqual([{ path: 'src/csv.ts', state: 'mudou' }])
    const rate = { action: 'rate', id: ids[PROVED], session_id: SESSION }
    await memory({ ...rate, rating: 'util' })
    await memory({ ...rate, rating: 'velha' })
    const rated = await memory({ action: 'get', id: ids[PROVED] })
    expect(rated.fact.ratings).toEqual({ util: 0, velha: 1, errada: 0 })
    expect(rated.fact.delivered).toBeGreaterThan(0)
    const refused = await app.fail('project_memory', { ...rate, session_id: undefined })
    expect(refused.message).toContain('session_id')
    expect((await app.fail('project_memory', { action: 'get', id: 99999 })).code).toBe('not_found')
  })

  it('task_graph file mostra os fatos do arquivo, com o sem prova marcado', async () => {
    const answer = await mcp('task_graph', { action: 'file', file: 'src/csv.ts', project: 'Loja' })
    expect(answer.facts_total).toBe(2)
    expect(answer.facts).toEqual([
      { id: ids[LOOSE], kind: 'regra', state: 'sem prova', text: LOOSE },
      { id: ids[PROVED], kind: 'armadilha', state: 'sem aviso', text: PROVED }
    ])
  })

  it('esquecido vai por último e marcado; nota útil o renova', async () => {
    const age = async (): Promise<void> => {
      await app.stop()
      app.sql(
        `UPDATE memory_facts SET updated_at = datetime('now', '-91 days') WHERE text = '${PROVED}'`
      )
      app.sql(`DELETE FROM memory_fact_uses WHERE kind <> 'entrega'`)
      await app.start()
    }
    await age()
    const lines = (session: string): string[] =>
      read(join(dir, 'src/csv.ts'), { session_id: session })
        .split('\n')
        .filter((line) => line.startsWith('- #'))
    expect(lines('esquecido')).toEqual([
      `- #${ids[FOLDER]} [regra] ${FOLDER}`,
      `- #${ids[PROVED]} [armadilha, a conferir] ${PROVED}`
    ])
    await memory({ action: 'rate', id: ids[PROVED], rating: 'util', session_id: 'esquecido' })
    expect(lines('renovado')).toEqual([
      `- #${ids[PROVED]} [armadilha] ${PROVED}`,
      `- #${ids[FOLDER]} [regra] ${FOLDER}`
    ])
  })

  describe('tasks vizinhas', () => {
    const BY_DEPENDENCY = 'Fila roda no Redis'
    const BY_MENTION = 'Cupom vence em trinta dias'
    const SAME_PROJECT = 'Boleto sai pelo banco parceiro'
    const place = tempDir()
    let current = 0

    const context = (session_id: string): string =>
      hook({
        hook_event_name: 'SubagentStart',
        session_id,
        cwd: place,
        agent_id: 'viz00001',
        agent_type: 'Explore'
      })
    const capsule = async (): Promise<string> =>
      (await mcp('task_capsule', { task_id: current })).capsule
    const rows = (session: string): Json[] =>
      app.query(
        "SELECT f.text, u.via, u.neighbor FROM memory_fact_uses u JOIN memory_facts f ON f.id = u.fact_id WHERE u.session_id = ? AND f.scope = 'projeto' ORDER BY f.text",
        [session]
      )
    const restart = async (parts: string): Promise<void> => {
      off = parts
      await app.restart()
    }

    beforeAll(async () => {
      await mcp('manage_structure', {
        entity: 'project',
        action: 'create',
        name: 'Vizinhas',
        fields: { working_dir: place }
      })
      const create = async (name: string, extra: Json = {}): Promise<number> =>
        (await mcp('create_task', { name, project: 'Vizinhas', ...extra })).created
      const parent = await create('Pagamentos')
      current = await create('Cobrar cliente', { parent_task_id: parent })
      const born = {
        [BY_DEPENDENCY]: await create('Alfa'),
        [BY_MENTION]: await create('Beta'),
        [SAME_PROJECT]: await create('Gama')
      }
      for (const [text, task_id] of Object.entries(born)) {
        await memory({ action: 'add', task_id, text })
      }
      await mcp('task_dependencies', {
        action: 'add',
        task_id: current,
        depends_on_id: born[BY_DEPENDENCY]
      })
      await mcp('write_notes', {
        task_id: born[BY_MENTION],
        markdown: `Ver @[Pagamentos](task:${parent}).`
      })
      await app.stop()
      app.sql(
        "UPDATE memory_facts SET source = 'comprovado' WHERE project_id = (SELECT id FROM projects WHERE name = 'Vizinhas')"
      )
      app.sql(
        `UPDATE tasks SET status = 'finalizada', is_archived = 1 WHERE id = ${born[BY_MENTION]}`
      )
      app.sql(`UPDATE tasks SET status = 'executando' WHERE id = ${current}`)
      await app.start()
    })

    it('dependência e menção (até da pai, em task arquivada) chegam; só o mesmo projeto, não', async () => {
      for (const text of [await capsule(), context('vizinhas')]) {
        expect(text).toContain(BY_DEPENDENCY)
        expect(text).toContain(BY_MENTION)
        expect(text).not.toContain(SAME_PROJECT)
      }
      await until('a contagem', async () => rows('vizinhas').length === 2)
      expect(rows('vizinhas')).toEqual([
        { text: BY_MENTION, via: 'subagente', neighbor: 1 },
        { text: BY_DEPENDENCY, via: 'subagente', neighbor: 1 }
      ])
    })

    it('parte desligada por PAMIS_MEMORY_OFF não entrega nem conta', async () => {
      await restart('vizinha,nada')
      for (const text of [await capsule(), context('sem-vizinha')]) {
        expect(text).toContain('Cobrar cliente')
        expect(text).not.toContain(BY_DEPENDENCY)
        expect(text).not.toContain(BY_MENTION)
      }
      expect(context('so-fixados')).toContain(GLOBAL)
      const before = app.query('SELECT COUNT(*) AS n FROM memory_fact_uses')
      await restart('arquivo, inicio,subagente,capsula')
      const session = { session_id: 'tudo-off', cwd: dir }
      expect(context('tudo-off')).not.toContain(GLOBAL)
      expect(start('startup', session)).not.toContain(GLOBAL)
      expect(start('compact', session)).not.toContain(GLOBAL)
      expect(read(join(dir, 'src/csv.ts'), session)).toBe('')
      expect(await capsule()).not.toContain('Memória do projeto')
      expect(app.query('SELECT COUNT(*) AS n FROM memory_fact_uses')).toEqual(before)
      await restart('')
      expect(await capsule()).toContain(BY_DEPENDENCY)
    })
  })

  describe('worktree dentro da pasta do projeto, fora de qualquer task', () => {
    const FACT = 'O total soma o frete'
    const FINDING = 'O frete vem em centavos'
    const repo = folder('um\n')
    const nested = join(repo, '.claude/worktrees/x')
    const other = join(repo, 'vendor/outro')
    const git = (cwd: string, ...args: string[]): void => {
      const user = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false']
      execFileSync('git', [...user, ...args], { cwd, stdio: 'ignore' })
    }
    const marked = (text: string): boolean => {
      expect(text).toContain(FACT)
      return text.includes(`[regra, a conferir] ${FACT}`)
    }

    beforeAll(async () => {
      git(repo, 'init')
      git(repo, 'add', '.')
      git(repo, 'commit', '-m', 'um')
      git(repo, 'worktree', 'add', nested)
      mkdirSync(join(other, 'src'), { recursive: true })
      writeFileSync(join(other, 'src/csv.ts'), 'um\n')
      git(other, 'init')
      await mcp('manage_structure', {
        entity: 'project',
        action: 'create',
        name: 'Repo',
        fields: { working_dir: repo }
      })
      const { id } = await memory({
        action: 'add',
        project: 'Repo',
        text: FACT,
        files: ['src/csv.ts']
      })
      await memory({ action: 'add', project: 'Repo', text: FOLDER, folder: 'src' })
      const { created } = await mcp('create_task', { name: 'Somar o frete', project: 'Repo' })
      await app.stop()
      app.sql(
        "UPDATE memory_facts SET source = 'comprovado' WHERE project_id = (SELECT id FROM projects WHERE name = 'Repo')"
      )
      app.sql(`UPDATE memory_facts SET pinned = 1 WHERE id = ${id}`)
      await app.start()
      await mcp('work_session', {
        action: 'start',
        task_id: created,
        session_id: 'nada',
        timer: false
      })
      await mcp('task_findings', {
        action: 'add',
        task_id: created,
        agent: 'caio',
        text: FINDING,
        files: ['src/csv.ts']
      })
    })

    it('a leitura entrega os fatos do arquivo e da pasta, e o achado', () => {
      const text = read(join(nested, 'src/csv.ts'), { session_id: 'aninhado', cwd: repo })
      expect(marked(text)).toBe(false)
      expect(text).toContain(FOLDER)
      expect(text).toContain(`[não conferido] ${FINDING}`)
    })

    it('outro repositório na pasta do projeto não recebe, mesmo com o caminho igual', () => {
      expect(read(join(other, 'src/csv.ts'), { session_id: 'outro', cwd: repo })).toBe('')
    })

    it('"a conferir" compara com o worktree em que o agente está', () => {
      writeFileSync(join(nested, 'src/csv.ts'), 'mudou\n')
      const events = [
        { hook_event_name: 'SubagentStart', agent_id: 'ana00002', agent_type: 'Explore' },
        { hook_event_name: 'SessionStart', source: 'startup' },
        { hook_event_name: 'SessionStart', source: 'compact' }
      ]
      for (const [index, event] of events.entries()) {
        const at = (cwd: string, name: string): boolean =>
          marked(hook({ ...event, session_id: `${name}-${index}`, cwd }))
        expect(at(nested, 'dentro'), JSON.stringify(event)).toBe(true)
        expect(at(repo, 'fora'), JSON.stringify(event)).toBe(false)
      }
      const text = read(join(nested, 'src/csv.ts'), { session_id: 'leitura', cwd: nested })
      expect(marked(text)).toBe(true)
      expect(text).toContain(`[conferir de novo] ${FINDING}`)
    })
  })

  it('projeto apagado: os fatos dele não chegam a ninguém', async () => {
    await app.stop()
    app.sql("DELETE FROM projects WHERE name = 'Loja'")
    app.sql(`UPDATE tasks SET working_dir = '${dir}' WHERE id = ${task}`)
    await app.start()
    expect(start('startup', { session_id: 'sessao-fim' })).not.toContain('Memória do projeto')
    expect(read(join(dir, 'src/csv.ts'), { session_id: 'sessao-fim' })).toBe('')
    expect((await app.fail('project_memory', { action: 'get', id: ids[PROVED] })).code).toBe(
      'not_found'
    )
  })
})
