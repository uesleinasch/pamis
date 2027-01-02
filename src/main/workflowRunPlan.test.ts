import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { runRoute } from './teamIntake'
import type { RunSettings } from './workflowQueries'
import { describe, expect, it } from 'vitest'
import type { AgentSkill } from '@shared/types'
import {
  closeFailedNotice,
  findClaudeBinary,
  fullAccessDirChanges,
  guardLaunch,
  isClaudeVersionOutput,
  LOGIN_SHELL_PATH_MARKER,
  loginShellPath,
  loginShellPathCommand,
  stepPath,
  onAbort,
  orphanStepGroups,
  pausedInLane,
  questionFeedText,
  queuedTaskDirChanges,
  readRunDirs,
  resumeRefusal,
  retryRefusal,
  turnsStopNotice,
  rolledBack,
  runDirRefusal,
  runWorkingDir,
  runsToStart,
  skillPluginDir,
  longOutputFile,
  stepLeftovers,
  stepLoopNotice,
  runSettingsFor,
  skillPluginFiles,
  withSupportSkills,
  stepSkills,
  taskDirChangeTexts,
  type QueuedRun
} from './workflowRunPlan'

const run = (
  id: number,
  status: QueuedRun['status'],
  workflow_id: number,
  team_id: number | null = null
): QueuedRun => ({ id, status, workflow_id, team_id })

describe('runsToStart', () => {
  it('começa na ordem de chegada, no máximo 2 no app', () => {
    expect(runsToStart([run(3, 'fila', 3), run(1, 'fila', 1), run(2, 'fila', 2)])).toEqual([1, 2])
  })

  it('uma run por vez por workflow fora de time', () => {
    expect(runsToStart([run(1, 'rodando', 1), run(2, 'fila', 1), run(3, 'fila', 2)])).toEqual([3])
    expect(runsToStart([run(1, 'fila', 1), run(2, 'fila', 1)])).toEqual([1])
  })

  it('uma run por vez por time, qualquer que seja o workflow', () => {
    expect(
      runsToStart([run(1, 'rodando', 1, 9), run(2, 'fila', 2, 9), run(3, 'fila', 3, 8)])
    ).toEqual([3])
  })

  it('run pausada segura a vez do time mas não ocupa vaga no app', () => {
    expect(
      runsToStart([
        run(1, 'pausada', 1, 9),
        run(2, 'pausada', 5),
        run(3, 'fila', 2, 9),
        run(4, 'fila', 3),
        run(5, 'fila', 4)
      ])
    ).toEqual([4, 5])
  })

  it('sub-run não entra na fila nem ocupa a vez do time', () => {
    const sub = { ...run(2, 'rodando', 2, 9), parent_step_id: 40 }
    expect(
      runsToStart([run(1, 'fila', 1, 9), sub, { ...run(3, 'fila', 3), parent_step_id: 41 }])
    ).toEqual([1])
  })

  it('não começa nada com o app cheio', () => {
    expect(runsToStart([run(1, 'rodando', 1), run(2, 'rodando', 2), run(3, 'fila', 3)])).toEqual([])
  })
})

describe('resumeRefusal', () => {
  const continuar = { type: 'continuar' }

  it('recusa retomar com o app no teto e deixa encerrar', () => {
    const runs = [run(1, 'rodando', 1), run(2, 'rodando', 2), run(3, 'pausada', 3)]
    expect(resumeRefusal(runs, 3, continuar)).toMatch(/Já há 2 execuções rodando/)
    expect(resumeRefusal(runs, 3, { type: 'sair' })).not.toBeNull()
    expect(resumeRefusal(runs, 3, { type: 'encerrar' })).toBeNull()
  })

  it('retoma com vaga, e sub-run não conta nem é barrada', () => {
    const sub = { ...run(4, 'rodando', 4), parent_step_id: 9 }
    expect(
      resumeRefusal([run(1, 'rodando', 1), sub, run(3, 'pausada', 3)], 3, continuar)
    ).toBeNull()
    const pausedSub = { ...run(5, 'pausada', 5), parent_step_id: 9 }
    expect(
      resumeRefusal([run(1, 'rodando', 1), run(2, 'rodando', 2), pausedSub], 5, continuar)
    ).toBeNull()
  })
})

describe('retryRefusal', () => {
  const failed = run(3, 'falhou', 3, 9)

  it('recusa com o time ocupado ou o app cheio; a fila do time não impede', () => {
    expect(retryRefusal([run(5, 'aguardando', 1, 9)], failed)).toMatch(/#5 do mesmo time/)
    expect(retryRefusal([run(5, 'rodando', 4)], run(3, 'falhou', 4))).toMatch(/mesmo workflow/)
    expect(retryRefusal([run(1, 'rodando', 1), run(2, 'rodando', 2)], failed)).toMatch(
      /Já há 2 execuções rodando/
    )
    expect(retryRefusal([run(1, 'rodando', 1), run(5, 'fila', 3, 9)], failed)).toBeNull()
  })
})

describe('pausedInLane', () => {
  it('acha a pausada que segura o time ou o próprio workflow fora de time', () => {
    const runs = [run(1, 'pausada', 1, 9), run(2, 'fila', 2, 9), run(3, 'pausada', 3)]
    expect(pausedInLane({ workflow_id: 2, team_id: 9 }, runs)?.id).toBe(1)
    expect(pausedInLane({ workflow_id: 3, team_id: null }, runs)?.id).toBe(3)
    expect(pausedInLane({ workflow_id: 4, team_id: null }, runs)).toBeUndefined()
    expect(pausedInLane({ workflow_id: 2, team_id: 8 }, runs)).toBeUndefined()
  })

  it('a aguardando resposta também segura a faixa', () => {
    const runs = [run(1, 'aguardando', 1, 9)]
    expect(pausedInLane({ workflow_id: 2, team_id: 9 }, runs)?.status).toBe('aguardando')
  })
})

describe('runSettingsFor', () => {
  const settings = (permission: 'restrito' | 'total', rules: string[]): RunSettings => ({
    workflow: {
      id: 1,
      permission_mode: permission,
      allowed_tools: rules.map((rule) => ({ rule }))
    } as RunSettings['workflow'],
    team: null,
    members: []
  })

  it('sem retrato, usa o de agora', () => {
    const now = settings('total', [])
    expect(runSettingsFor(null, now)).toBe(now)
  })

  it('com retrato, a permissão é a do começo e as regras permitidas são as de agora', () => {
    const got = runSettingsFor(settings('restrito', []), settings('total', ['Bash(ls)']))
    expect(got.workflow.permission_mode).toBe('restrito')
    expect(got.workflow.allowed_tools).toEqual([{ rule: 'Bash(ls)' }])
  })
})

describe('stepLeftovers', () => {
  it('sobra só o log: token, agentes e plugin do passo saem', () => {
    expect(
      stepLeftovers(['3.jsonl', '3.mcp.json', '3.agents.json', '3.plugin', '4.jsonl'])
    ).toEqual(['3.mcp.json', '3.agents.json', '3.plugin'])
    expect(stepLeftovers(['3.jsonl'])).toEqual([])
  })

  it('o material longo dos passos fica até a poda apagar a execução', () => {
    expect(stepLeftovers(['3.jsonl', 'passos', '3.mcp.json'])).toEqual(['3.mcp.json'])
  })
})

describe('longOutputFile', () => {
  it('um arquivo por passo em passos/, dentro da pasta da execução', () => {
    expect(longOutputFile('/d/workflow-runs', 7, 'rev', 12)).toBe(
      join('/d/workflow-runs', '7', 'passos', 'rev-12.md')
    )
    expect(longOutputFile('/d/workflow-runs', 7, '../x y', 3)).toBe(
      join('/d/workflow-runs', '7', 'passos', '___x_y-3.md')
    )
  })

  it('passos do mesmo nó (delegação, volta do laço) não dividem o arquivo', () => {
    const files = [12, 13, 14].map((step) => longOutputFile('/d/workflow-runs', 7, 'lider', step))
    expect(new Set(files).size).toBe(3)
    expect(files.map((f) => dirname(f))).toEqual(
      Array(3).fill(join('/d/workflow-runs', '7', 'passos'))
    )
  })
})

describe('skillPluginDir', () => {
  it('uma pasta por passo, dentro da pasta da execução que a poda apaga', () => {
    expect(skillPluginDir('/d/workflow-runs', 7, 3)).toBe(join('/d/workflow-runs', '7', '3.plugin'))
    expect(skillPluginDir('/d/workflow-runs', 7, 4)).not.toBe(
      skillPluginDir('/d/workflow-runs', 7, 3)
    )
  })
})

describe('findClaudeBinary', () => {
  const home = '/home/u'
  const only =
    (...paths: string[]) =>
    (p: string): boolean =>
      paths.includes(p)

  it('prefere ~/.local/bin e depois procura no PATH', () => {
    const local = join(home, '.local', 'bin', 'claude')
    expect(findClaudeBinary({ home, pathEnv: '/opt/x', isExecutable: only(local) })).toBe(local)
    expect(
      findClaudeBinary({ home, pathEnv: '/a::/opt/x', isExecutable: only('/opt/x/claude') })
    ).toBe('/opt/x/claude')
    expect(findClaudeBinary({ home, pathEnv: '', isExecutable: () => false })).toBeNull()
  })

  it('acha instalações por npm, bun e volta fora do PATH', () => {
    for (const dir of ['.claude/local', '.npm-global/bin', '.bun/bin', '.volta/bin']) {
      const bin = join(home, dir, 'claude')
      expect(findClaudeBinary({ home, pathEnv: '', isExecutable: only(bin) })).toBe(bin)
    }
    expect(
      findClaudeBinary({ home, pathEnv: '', isExecutable: only('/usr/local/bin/claude') })
    ).toBe('/usr/local/bin/claude')
  })

  it('procura no nvm da versão mais nova para a mais velha', () => {
    const nvm = join(home, '.nvm', 'versions', 'node')
    const bin = (v: string): string => join(nvm, v, 'bin', 'claude')
    const listDir = (p: string): string[] => (p === nvm ? ['v9.1.0', 'v20.3.1', 'v18.0.0'] : [])
    expect(
      findClaudeBinary({
        home,
        pathEnv: '',
        listDir,
        isExecutable: only(bin('v9.1.0'), bin('v18.0.0'))
      })
    ).toBe(bin('v18.0.0'))
  })

  it('usa o binário escolhido enquanto ele for executável', () => {
    const local = join(home, '.local', 'bin', 'claude')
    const chosen = '/opt/claude/claude'
    expect(findClaudeBinary({ home, pathEnv: '', chosen, isExecutable: only(chosen, local) })).toBe(
      chosen
    )
    expect(findClaudeBinary({ home, pathEnv: '', chosen, isExecutable: only(local) })).toBe(local)
  })
})

describe('stepPath', () => {
  it('põe o PATH do shell na frente, sem repetir nem deixar pasta vazia', () => {
    expect(stepPath('/home/u/.nvm/bin:/usr/bin', '/usr/bin:/opt/x:')).toBe(
      '/home/u/.nvm/bin:/usr/bin:/opt/x'
    )
    expect(stepPath('', '/usr/bin')).toBe('/usr/bin')
  })
})

describe('loginShellPath', () => {
  it('lê o PATH do shell de login ignorando o que o rc imprime', () => {
    const out = `bem-vindo\n${LOGIN_SHELL_PATH_MARKER}/home/u/.nvm/bin:/usr/bin\n`
    expect(loginShellPath(out)).toBe('/home/u/.nvm/bin:/usr/bin')
    expect(loginShellPath('nada aqui')).toBe('')
  })

  it('o comando imprime a marca que a leitura procura', () => {
    expect(loginShellPathCommand()).toContain(LOGIN_SHELL_PATH_MARKER)
  })
})

describe('isClaudeVersionOutput', () => {
  it('só aceita a saída do Claude Code', () => {
    expect(isClaudeVersionOutput('2.1.337 (Claude Code)\n')).toBe(true)
    expect(isClaudeVersionOutput('ls (GNU coreutils) 9.4')).toBe(false)
  })
})

const skill = (id: number, name: string, extra: Partial<AgentSkill> = {}): AgentSkill => ({
  id,
  team_id: null,
  name,
  description: '',
  body: 'Faça assim.',
  source: 'local',
  external_name: null,
  created_at: '',
  updated_at: '',
  ...extra
})

describe('stepSkills', () => {
  const all = [
    skill(1, 'Do agente'),
    skill(2, 'Extra do passo', { team_id: 5 }),
    skill(3, 'Sem vínculo'),
    skill(4, 'De outro time', { team_id: 9 })
  ]
  const names = (list: AgentSkill[]): string[] => list.map((s) => s.name)

  it('leva as skills do agente e as extras do nó, não as outras', () => {
    expect(names(stepSkills(all, { skill_ids: [1] }, { skill_ids: [2, 1] }, 5))).toEqual([
      'Do agente',
      'Extra do passo'
    ])
  })

  it('sem agente nem extras, nenhuma skill', () => {
    expect(stepSkills(all, null, {}, 5)).toEqual([])
  })

  it('não leva skill de outro time', () => {
    expect(names(stepSkills(all, { skill_ids: [4] }, { skill_ids: [2] }, null))).toEqual([])
  })

  it('skills dos agentes de apoio entram no plugin do passo', () => {
    const owner = withSupportSkills({ skill_ids: [1] }, [
      { agent: { skill_ids: [3] } },
      { agent: { skill_ids: [4] } }
    ])
    const skills = stepSkills(all, owner, {}, 5)
    expect(names(skills)).toEqual(['Do agente', 'Sem vínculo'])
    expect(skillPluginFiles(skills).map((f) => f.path)).toHaveLength(3)
    expect(
      names(stepSkills(all, withSupportSkills(null, [{ agent: { skill_ids: [3] } }]), {}, 5))
    ).toEqual(['Sem vínculo'])
  })
})

describe('skillPluginFiles', () => {
  it('gera o plugin.json e um SKILL.md por skill local, com nomes únicos', () => {
    const files = skillPluginFiles([
      skill(1, 'Revisão de Código', { description: 'Revisa\n"o diff"' }),
      skill(2, 'revisão de código'),
      skill(3, 'Do Claude', { source: 'claude', external_name: 'x' })
    ])
    expect(files.map((f) => f.path)).toEqual([
      join('.claude-plugin', 'plugin.json'),
      join('skills', 'revisao-de-codigo', 'SKILL.md'),
      join('skills', 'revisao-de-codigo-2', 'SKILL.md')
    ])
    expect(JSON.parse(files[0].content).name).toBe('crafytask')
    expect(files[1].content).toBe(
      '---\nname: revisao-de-codigo\ndescription: "Revisa \\"o diff\\""\n---\n\nFaça assim.\n'
    )
    expect(files[2].content).toContain('description: "revisão de código"')
  })
})

describe('runWorkingDir', () => {
  const none = { task: null, workflow: null, project: null, team: null }

  it('segue task, workflow, projeto, time e por fim a pasta pessoal', () => {
    const all = { task: '/t', workflow: '/w', project: '/p', team: '/time' }
    expect(runWorkingDir(all, '/home')).toBe('/t')
    expect(runWorkingDir({ ...all, task: null }, '/home')).toBe('/w')
    expect(runWorkingDir({ ...all, task: null, workflow: null }, '/home')).toBe('/p')
    expect(runWorkingDir({ ...none, team: '/time' }, '/home')).toBe('/time')
    expect(runWorkingDir(none, '/home')).toBe('/home')
  })
})

describe('runDirRefusal', () => {
  const none = { task: null, workflow: null, project: null, team: null }

  it('recusa pasta protegida explícita em qualquer permissão', () => {
    expect(runDirRefusal({ ...none, task: '/etc' }, '/home/u', false)).toMatch(/Pasta protegida/)
    expect(runDirRefusal({ ...none, team: '/' }, '/home/u', true)).toMatch(/Pasta protegida/)
    expect(runDirRefusal({ ...none, workflow: '/tmp' }, '/home/u', true)).toBeNull()
  })

  it('sem pasta, recusa só a permissão total na pasta pessoal', () => {
    expect(runDirRefusal(none, '/home/u', false)).toBeNull()
    expect(runDirRefusal(none, '/home/u', true)).toContain('permissão total na sua pasta pessoal')
  })
})

describe('readRunDirs', () => {
  it('lê a pasta da task (ou do projeto dela), do projeto e do time do workflow', () => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(`
      CREATE TABLE projects (id INTEGER PRIMARY KEY, working_dir TEXT);
      CREATE TABLE agent_teams (id INTEGER PRIMARY KEY, working_dir TEXT);
      CREATE TABLE tasks (id INTEGER PRIMARY KEY, working_dir TEXT, project_id INTEGER);
      INSERT INTO projects VALUES (1, '/p1'), (2, '/p2');
      INSERT INTO agent_teams VALUES (4, '/time');
      INSERT INTO tasks VALUES (10, '/t', NULL), (11, NULL, 2);
    `)
    const db = { prepare: (sql: string) => raw.prepare(sql), transaction: (fn: () => void) => fn }
    const workflow = { working_dir: null, project_id: 1, team_id: 4 }
    expect(readRunDirs(db, workflow, 10)).toEqual({
      task: '/t',
      workflow: null,
      project: '/p1',
      team: '/time'
    })
    expect(readRunDirs(db, workflow, 11).task).toBe('/p2')
    expect(readRunDirs(db, { working_dir: '/w', project_id: null, team_id: null }, null)).toEqual({
      task: null,
      workflow: '/w',
      project: null,
      team: null
    })
  })
})

describe('fullAccessDirChanges', () => {
  it('só aponta workflow com permissão total cuja pasta muda, sem repetir', () => {
    const check = { workflow: 'Deploy', fullAccess: true, confirmed: '/a', dir: '/b' }
    expect(
      fullAccessDirChanges([
        check,
        { ...check },
        { ...check, workflow: 'Leitura', fullAccess: false },
        { ...check, workflow: 'Mesma', dir: '/a' }
      ])
    ).toEqual(['permissão total na pasta /b (workflow "Deploy")'])
    expect(fullAccessDirChanges([])).toEqual([])
  })
})

describe('rolledBack', () => {
  const setup = (): { raw: DatabaseSync; db: Parameters<typeof rolledBack>[0] } => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(`
      CREATE TABLE projects (id INTEGER PRIMARY KEY, working_dir TEXT);
      CREATE TABLE agent_teams (id INTEGER PRIMARY KEY, working_dir TEXT);
      CREATE TABLE tasks (id INTEGER PRIMARY KEY, working_dir TEXT, project_id INTEGER);
      INSERT INTO projects VALUES (1, '/velha');
      INSERT INTO tasks VALUES (10, NULL, 1);
    `)
    const db = {
      prepare: (sql: string) => raw.prepare(sql),
      transaction: (fn: () => void) => () => {
        raw.exec('BEGIN')
        try {
          fn()
          raw.exec('COMMIT')
        } catch (error) {
          raw.exec('ROLLBACK')
          throw error
        }
      }
    }
    return { raw, db }
  }
  const workflow = { working_dir: null, project_id: 1, team_id: null }

  it('lê a pasta depois da escrita e desfaz a escrita', () => {
    const { db } = setup()
    const after = rolledBack(db, () => {
      db.prepare("UPDATE projects SET working_dir = '/nova' WHERE id = 1").run()
      return [readRunDirs(db, workflow, 10).task, readRunDirs(db, workflow, null).project]
    })
    expect(after).toEqual(['/nova', '/nova'])
    expect(readRunDirs(db, workflow, 10).task).toBe('/velha')
  })

  it('repassa outro erro, também desfazendo', () => {
    const { db } = setup()
    expect(() =>
      rolledBack(db, () => {
        db.prepare("UPDATE projects SET working_dir = '/nova' WHERE id = 1").run()
        throw new Error('falhou')
      })
    ).toThrow('falhou')
    expect(readRunDirs(db, workflow, null).project).toBe('/velha')
  })
})

describe('queuedTaskDirChanges', () => {
  const setup = (): Parameters<typeof queuedTaskDirChanges>[0] => {
    const raw = new DatabaseSync(':memory:')
    raw.exec(`
      CREATE TABLE projects (id INTEGER PRIMARY KEY, working_dir TEXT);
      CREATE TABLE agent_teams (id INTEGER PRIMARY KEY, working_dir TEXT);
      CREATE TABLE tasks (id INTEGER PRIMARY KEY, working_dir TEXT, project_id INTEGER);
      INSERT INTO projects VALUES (1, '/proj-a'), (2, '/proj-b'), (3, NULL);
      INSERT INTO tasks VALUES (10, NULL, 1), (11, '/propria', 1);
    `)
    return {
      prepare: (sql: string) => raw.prepare(sql),
      transaction: (fn: () => void) => () => {
        raw.exec('BEGIN')
        try {
          fn()
          raw.exec('COMMIT')
        } catch (error) {
          raw.exec('ROLLBACK')
          throw error
        }
      }
    }
  }
  const triage = {
    run_id: 63,
    workflow: { name: 'Triagem', working_dir: '/wf', project_id: null },
    team_id: 4,
    team: 'Jira'
  }
  const dirOf = (db: ReturnType<typeof setup>, id: number): unknown =>
    db.prepare('SELECT working_dir, project_id FROM tasks WHERE id = ?').get(id)

  it('aponta de → para da execução quando a pasta efetiva muda, sem gravar', () => {
    const db = setup()
    expect(queuedTaskDirChanges(db, 10, { working_dir: '/nova' }, [triage], '/home')).toEqual([
      { run_id: 63, workflow: 'Triagem', team: 'Jira', from: '/proj-a', to: '/nova' }
    ])
    expect(queuedTaskDirChanges(db, 10, { project_id: 2 }, [triage], '/home')).toEqual([
      { run_id: 63, workflow: 'Triagem', team: 'Jira', from: '/proj-a', to: '/proj-b' }
    ])
    expect(dirOf(db, 10)).toEqual({ working_dir: null, project_id: 1 })
  })

  it('herdar do projeto e projeto sem pasta caem na pasta do workflow', () => {
    const db = setup()
    expect(queuedTaskDirChanges(db, 11, { working_dir: null }, [triage], '/home')[0]).toMatchObject(
      { from: '/propria', to: '/proj-a' }
    )
    expect(queuedTaskDirChanges(db, 10, { project_id: 3 }, [triage], '/home')[0]).toMatchObject({
      from: '/proj-a',
      to: '/wf'
    })
  })

  it('task com pasta própria: trocar o projeto não muda nada', () => {
    expect(queuedTaskDirChanges(setup(), 11, { project_id: 2 }, [triage], '/home')).toEqual([])
  })

  it('sem execução, sem mudança de pasta ou com a mesma pasta, nada a confirmar', () => {
    const db = setup()
    expect(queuedTaskDirChanges(db, 10, { working_dir: '/nova' }, [], '/home')).toEqual([])
    expect(queuedTaskDirChanges(db, 10, {}, [triage], '/home')).toEqual([])
    expect(queuedTaskDirChanges(db, 10, { working_dir: '/proj-a' }, [triage], '/home')).toEqual([])
  })

  it('vira o texto do confirm_token do MCP, sem repetir', () => {
    const change = { run_id: 1, workflow: 'Deploy', team: null, from: '/a', to: '/b' }
    expect(taskDirChangeTexts([change, { ...change, run_id: 2 }])).toEqual([
      'permissão total na pasta /b (workflow "Deploy")'
    ])
  })
})

describe('orphanStepGroups', () => {
  it('só encerra o processo que ainda é o passo, nunca um PID reusado', () => {
    const dir = '/data/workflow-runs'
    const procs: Record<number, string> = {
      101: ['claude', '-p', '--mcp-config', join(dir, '7', '30.mcp.json'), ''].join('\0'),
      102: ['bash', '-c', 'sleep 9', ''].join('\0'),
      103: ['claude', '--mcp-config', join(dir, '7', '99.mcp.json'), ''].join('\0')
    }
    const steps = [
      { id: 30, run_id: 7, pid: 101 },
      { id: 31, run_id: 7, pid: 102 },
      { id: 32, run_id: 7, pid: 103 },
      { id: 33, run_id: 8, pid: 104 }
    ]

    expect(orphanStepGroups(steps, dir, (pid) => procs[pid] ?? null)).toEqual([101])
  })

  it('reconhece o nó Comando pela marca no ambiente, mesmo depois do exec do sh', () => {
    const dir = '/data/workflow-runs'
    const env = (mark: string): string =>
      ['HOME=/home/u', `PAMIS_COMMAND_STEP=${mark}`, ''].join('\0')
    const procs: Record<number, string> = {
      201: ['npx', 'vitest', 'run', ''].join('\0') + '\0' + env(join(dir, '7', '40.cmd')),
      202: ['npx', 'vitest', 'run', ''].join('\0') + '\0' + env(join(dir, '7', '140.cmd')),
      203: ['sleep', '9', ''].join('\0') + '\0' + 'HOME=/home/u\0'
    }
    const steps = [
      { id: 40, run_id: 7, pid: 201 },
      { id: 41, run_id: 7, pid: 202 },
      { id: 42, run_id: 7, pid: 203 }
    ]

    expect(orphanStepGroups(steps, dir, (pid) => procs[pid] ?? null)).toEqual([201])
  })
})

describe('guardLaunch', () => {
  it('exceção no lançamento vira passo falho com a mensagem', async () => {
    const result = await guardLaunch(async () => {
      throw new Error('spawn E2BIG')
    })
    expect(result).toEqual({
      ok: false,
      output: null,
      error: 'Não consegui iniciar o Claude Code: spawn E2BIG',
      sessionId: null,
      costUsd: 0,
      identity: ''
    })
  })

  it('lançamento que deu certo passa direto', async () => {
    const done = { ok: true, output: 'x', error: null, sessionId: 's', costUsd: 1, identity: 'i' }
    expect(await guardLaunch(async () => done)).toBe(done)
  })
})

describe('onAbort', () => {
  it('sinal já abortado dispara na hora', () => {
    const ctrl = new AbortController()
    ctrl.abort()
    let calls = 0
    onAbort(ctrl.signal, () => calls++)
    expect(calls).toBe(1)
  })

  it('dispara uma vez ao abortar e nada depois de soltar', () => {
    const a = new AbortController()
    let calls = 0
    onAbort(a.signal, () => calls++)
    a.abort()
    a.abort()
    expect(calls).toBe(1)
    const b = new AbortController()
    onAbort(b.signal, () => calls++)()
    b.abort()
    expect(calls).toBe(1)
  })
})

describe('aguardando resposta na fila', () => {
  it('segura a vez do time e do workflow, mas não ocupa vaga no app', () => {
    expect(runsToStart([run(1, 'aguardando', 1, 9), run(2, 'fila', 2, 9)])).toEqual([])
    expect(
      runsToStart([
        run(1, 'aguardando', 1),
        run(2, 'aguardando', 2),
        run(3, 'rodando', 3),
        run(4, 'fila', 4)
      ])
    ).toEqual([4])
  })
})

describe('questionFeedText', () => {
  it('a primeira linha é o título e o resto, o corpo', () => {
    expect(questionFeedText('Publicar a v3?\nNotas:\n- a')).toEqual({
      title: 'Publicar a v3?',
      body: 'Notas:\n- a'
    })
    expect(questionFeedText('  ')).toEqual({ title: 'Pergunta sem texto', body: '' })
  })

  it('linha longa demais vira título cortado e a pergunta inteira no corpo', () => {
    const long = 'x'.repeat(250)
    const { title, body } = questionFeedText(long)
    expect(title).toHaveLength(200)
    expect(title.endsWith('…')).toBe(true)
    expect(body).toBe(long)
  })
})

describe('closeFailedNotice', () => {
  it('a falha ao fechar a execução vira erro no Feed, ligado à execução', () => {
    const notice = closeFailedNotice(
      { run: { id: 12, task_id: 7 }, workflow: { id: 3, name: 'Revisar PR' }, team: { id: 2 } },
      'A execução não pode ir de cancelada para falhou.'
    )
    expect(notice).toEqual({
      origin: 'workflow',
      tone: 'erro',
      title: 'Revisar PR: a execução #12 não fechou',
      body: 'Não consegui gravar o fim da execução: A execução não pode ir de cancelada para falhou.',
      workflow_id: 3,
      run_id: 12,
      task_id: 7,
      team_id: 2,
      route: '/workflows/runs/12'
    })
    expect(
      closeFailedNotice(
        { run: { id: 1, task_id: null }, workflow: { id: 3, name: 'X' }, team: null },
        'e'
      )
    ).toMatchObject({ task_id: null, team_id: null })
  })
})

describe('stepLoopNotice', () => {
  const ctx = { run: { id: 59, task_id: 7 }, workflow: { id: 3 }, team: { id: 2 } }
  const step = { id: 41, label: 'Executor' }

  it('parada no limite de turnos manda para a execução', () => {
    expect(turnsStopNotice(ctx, step, 40)).toMatchObject({
      tone: 'aviso',
      title: 'Passo Executor parou no limite de 40 turnos',
      body: 'A execução falhou antes de o passo terminar. Abra a execução e use Retomar passo para continuar de onde parou.',
      route: runRoute(59)
    })
  })

  it('chamada repetida vira aviso no Feed com a ferramenta e o comando', () => {
    expect(
      stepLoopNotice(ctx, step, {
        kind: 'repeat',
        count: 5,
        tool: 'Bash',
        input: { command: 'npx vitest run a.test.ts', description: 'Testa' }
      })
    ).toEqual({
      origin: 'workflow',
      tone: 'aviso',
      title: 'Passo Executor repetiu a mesma chamada 5 vezes',
      body: 'Bash: npx vitest run a.test.ts. A execução continua. Abra para ver o que o passo está fazendo ou cancelar.',
      workflow_id: 3,
      run_id: 59,
      step_id: 41,
      step_label: 'Executor',
      task_id: 7,
      team_id: 2,
      route: runRoute(59),
      dedupe_key: 'passo:laco:41:repeat'
    })
  })

  it('recusas seguidas, passo sem nome e comando longo cortado em 200 caracteres', () => {
    const notice = stepLoopNotice(
      { ...ctx, team: null },
      { id: 41, label: null },
      { kind: 'denials', count: 4, tool: 'Bash', input: { command: 'x'.repeat(300) } }
    )
    expect(notice.title).toBe('Um passo teve 4 pedidos negados seguidos')
    expect(notice.body).toMatch(/^Bash: x{200}…\. A execução continua\./)
    expect(notice.team_id).toBeNull()
  })
})
