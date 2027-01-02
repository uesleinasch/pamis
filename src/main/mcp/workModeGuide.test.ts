import { describe, expect, it } from 'vitest'
import { WORK_MODE_ARG, workModeSummary, workModeView } from './workModeGuide'

const task = (
  work_mode: object | null,
  extra: object = {}
): Parameters<typeof workModeView>[0] => ({
  id: 1,
  name: 'T',
  work_mode: work_mode && JSON.stringify(work_mode),
  ...extra
})
const text = (mode: object): string => workModeView(task(mode), [])!.instructions.join('\n')

describe('workModeView', () => {
  it('sem nada ligado não acrescenta nada à resposta', () => {
    expect(workModeView(task(null), [task(null)])).toBeNull()
    expect(workModeView(task({ subagents: false, parallel: false }), [])).toBeNull()
  })

  it('subagentes levam o limite e a regra de escrita', () => {
    expect(text({ subagents: true, max_subagents: 4 })).toMatch(
      /no máximo 4[\s\S]*Em paralelo, só leitura/
    )
    expect(text({ subagents: true, parallel: true })).toMatch(/em cada worktree[\s\S]*git worktree/)
  })

  it('o limite sozinho, sem subagentes, não gera instrução', () => {
    expect(workModeView(task({ max_subagents: 5 }), [])).toBeNull()
  })

  it.each([
    ['tdd', /TDD/],
    ['sdd', /SDD/],
    ['auto', /escolha o método/]
  ])('método %s', (method, expected) => {
    expect(text({ method })).toMatch(expected)
  })

  it('Portal herda, combina com o método e cita os dois agentes', () => {
    const view = workModeView(
      task({ method: 'tdd' }, { project_work_mode: '{"portal":true}' }),
      []
    )!
    expect(view.settings.portal).toEqual({ value: true, source: 'project' })
    expect(view.instructions.join('\n')).toMatch(
      /pamis-leitor[\s\S]*pamis-escritor[\s\S]*Método TDD/
    )
    expect(workModeView(task({ portal: false }), [])).toBeNull()
  })

  it('modelo cita a versão, o id e o agente', () => {
    const result = text({ model: 'claude-opus-5-5' })
    expect(result).toContain('Opus 5.5 (claude-opus-5-5)')
    expect(result).toContain('subagent_type pamis-opus-5-5')
  })

  it('mostra a origem e só as opções definidas', () => {
    const view = workModeView(task(null, { project_work_mode: '{"method":"tdd"}' }), [])
    expect(view?.settings).toEqual({ method: { value: 'tdd', source: 'project' } })
  })

  it('lista só a subtarefa com modelo diferente do da task', () => {
    const parent = { model: 'claude-opus-5-6' }
    const inherits = { parent_work_mode: JSON.stringify(parent) }
    const view = workModeView(task(parent), [
      { ...task(null, inherits), id: 2 },
      { ...task({ model: 'claude-sonnet-5-6' }, inherits), id: 3 }
    ])
    expect(view?.subtask_models).toEqual([
      { id: 3, model: 'claude-sonnet-5-6', agent: 'pamis-sonnet-5-6' }
    ])
  })
})

describe('workModeSummary', () => {
  const MODEL =
    'Modelo: Fable 5.2. Se a sessão principal não roda nele, ela delega a execução ao agente pamis-fable-5-2 (subagent_type pamis-fable-5-2), sem o parâmetro model.'
  const LIMIT = 'No máximo 2 subagentes ao mesmo tempo. Commit, push e merge na sessão principal.'
  const mode = { model: 'claude-fable-5-2', subagents: true, max_subagents: 2 }

  it('modelo primeiro, depois o limite de subagentes', () => {
    expect(workModeSummary(task(mode))).toBe(`${MODEL} ${LIMIT}`)
  })

  it.each(['parent_work_mode', 'project_work_mode'])('vale igual herdado de %s', (field) => {
    expect(workModeSummary(task(null, { [field]: JSON.stringify(mode) }))).toBe(`${MODEL} ${LIMIT}`)
  })

  it('subagentes desligados na task não citam o limite herdado', () => {
    const own = task({ subagents: false }, { parent_work_mode: JSON.stringify(mode) })
    expect(workModeSummary(own)).toBe(MODEL)
  })

  it('sem modelo só traz as outras opções; sem modo, fica vazio', () => {
    expect(workModeSummary(task({ subagents: true, max_subagents: 1, method: 'tdd' }))).toBe(
      'No máximo 1 subagente ao mesmo tempo. Commit, push e merge na sessão principal. Método TDD.'
    )
    expect(workModeSummary(task(null))).toBe('')
    expect(workModeSummary(task({ subagents: false }))).toBe('')
  })

  it('cita a subtarefa com modelo próprio', () => {
    const subtask = { ...task({ model: 'claude-opus-5-6' }), id: 3 }
    expect(workModeSummary(task(mode), [subtask])).toBe(
      `${MODEL} ${LIMIT} Subtarefas com modelo próprio: #3 no agente pamis-opus-5-6.`
    )
  })

  it('a instrução do modelo é a primeira de todas', () => {
    const all = { ...mode, portal: true, parallel: true, method: 'tdd' }
    expect(workModeView(task(all), [])!.instructions[0]).toMatch(/^Modelo: Fable 5\.2/)
  })
})

describe('modelo de planejamento', () => {
  const plan_model = 'claude-fable-5-2'
  const model = 'claude-opus-5-6'

  it('diferente do de implementação, cada fase cita o próprio agente', () => {
    const [plan, build] = workModeView(task({ plan_model, model }), [])!.instructions
    expect(plan).toMatch(/^Planejamento em Fable 5\.2 .*pamis-fable-5-2.*cada subtarefa completa/)
    expect(plan).not.toContain('opus')
    expect(build).toMatch(/^Implementação em Opus 5\.6 .*pamis-opus-5-6/)
    expect(build).not.toContain('fable')
    expect(text({ plan_model, model })).not.toContain('Modelo:')
    expect(workModeSummary(task({ plan_model, model }))).toMatch(
      /^Planejamento em Fable 5\.2: .*pamis-fable-5-2.* Implementação em Opus 5\.6: .*pamis-opus-5-6/
    )
  })

  it('igual ao de implementação, o texto é o de um modelo só', () => {
    const both = task({ plan_model: model, model })
    expect(workModeView(both, [])!.instructions).toEqual(
      workModeView(task({ model }), [])!.instructions
    )
    expect(workModeSummary(both)).toBe(workModeSummary(task({ model })))
  })

  it('sozinho, só fala do planejamento', () => {
    expect(text({ plan_model })).toMatch(/^Planejamento em Fable 5\.2/)
    expect(text({ plan_model })).not.toContain('Implementação')
  })

  it('não entra em subtask_models', () => {
    const subtask = {
      ...task({ plan_model }, { parent_work_mode: JSON.stringify({ model }) }),
      id: 2
    }
    expect(workModeView(task({ plan_model, model }), [subtask])).not.toHaveProperty(
      'subtask_models'
    )
  })
})

describe('trabalho paralelo', () => {
  const parallel = task({ parallel: true }, { name: 'Refatoração visual' })

  it('sem worktree manda criar e gravar; com worktree manda voltar a ele', () => {
    const create = workModeView(parallel, [])!.instructions.join('\n')
    expect(create).toContain(`.claude/worktrees/${parallel.id}-refatoracao-visual`)
    expect(create).toContain('update_task (worktree_dir')
    const back = workModeView({ ...parallel, worktree_dir: '/wt/a', git_branch: 'feature/a' }, [])!
    expect(back.instructions.join('\n')).toContain('já tem worktree em /wt/a, na branch feature/a')
    expect(back.instructions.join('\n')).not.toContain('worktree add "')
  })

  it('separa as subtarefas livres das que esperam, ou as irmãs quando a task é subtarefa', () => {
    const queue = [
      { ...task(null), id: 2, status: 'executando' as const, blocked_by: [] },
      { ...task(null), id: 3, blocked_by: [2] }
    ]
    const expected = {
      free: [{ id: 2, status: 'executando' }],
      waiting: [{ id: 3, waits_for: [2] }]
    }
    expect(workModeView(parallel, queue)!.parallel_subtasks).toMatchObject(expected)
    expect(workModeView(parallel, [], queue)!.parallel_subtasks).toMatchObject(expected)
    expect(workModeView(task({ subagents: true }), queue)).not.toHaveProperty('parallel_subtasks')
  })
})

describe('WORK_MODE_ARG', () => {
  it('aceita null para voltar a herdar e recusa apelido e campo desconhecido', () => {
    expect(WORK_MODE_ARG.safeParse({ model: 'Opus 5.6', method: null, portal: true }).success).toBe(
      true
    )
    expect(WORK_MODE_ARG.safeParse({ model: 'opus' }).success).toBe(false)
    expect(WORK_MODE_ARG.safeParse({ plan_model: 'Fable 5.2' }).success).toBe(true)
    expect(WORK_MODE_ARG.safeParse({ plan_model: 'fable' }).success).toBe(false)
    expect(WORK_MODE_ARG.safeParse({ modelo: 'Opus 5.6' }).success).toBe(false)
  })
})
