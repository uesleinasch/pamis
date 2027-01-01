import { describe, expect, it } from 'vitest'
import { WORK_MODE_ARG, workModeView } from './workModeGuide'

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
    expect(WORK_MODE_ARG.safeParse({ modelo: 'Opus 5.6' }).success).toBe(false)
  })
})
