import { describe, expect, it } from 'vitest'
import { deleteTaskNotice, plural, runsCancelNotice, todayToggle } from './bulkActionText'

describe('plural', () => {
  it('usa o singular só para um', () => {
    expect(plural(1, 'tarefa arquivada', 'tarefas arquivadas')).toBe('1 tarefa arquivada')
    expect(plural(3, 'tarefa arquivada', 'tarefas arquivadas')).toBe('3 tarefas arquivadas')
    expect(plural(0, 'tarefa', 'tarefas')).toBe('0 tarefas')
  })
})

describe('runsCancelNotice', () => {
  it('só aparece com execução a cancelar e concorda com a quantidade', () => {
    expect(runsCancelNotice(0)).toBe('')
    expect(runsCancelNotice(1)).toBe(' 1 execução de workflow ainda não encerrada é cancelada.')
    expect(runsCancelNotice(3)).toBe(
      ' 3 execuções de workflow ainda não encerradas são canceladas.'
    )
  })
})

describe('deleteTaskNotice', () => {
  it('avisa o que sai junto e acrescenta as execuções canceladas', () => {
    expect(deleteTaskNotice(0)).toBe(
      'Apaga a tarefa, as sessões, as notas e o desenho. No Notion e no Google também, se estiverem ligados.'
    )
    expect(deleteTaskNotice(2)).toBe(
      'Apaga a tarefa, as sessões, as notas e o desenho. No Notion e no Google também, se estiverem ligados. 2 execuções de workflow ainda não encerradas são canceladas.'
    )
  })
})

describe('todayToggle', () => {
  const today = '2026-11-18'

  it('planeja para hoje se alguma ainda não está no plano', () => {
    expect(todayToggle([{ scheduled_date: today }, { scheduled_date: null }], today)).toEqual({
      date: today,
      success: 'No plano de hoje'
    })
  })

  it('tira do plano quando todas já estão em hoje', () => {
    expect(todayToggle([{ scheduled_date: today }, { scheduled_date: today }], today)).toEqual({
      date: null,
      success: 'Fora do plano de hoje'
    })
  })
})
