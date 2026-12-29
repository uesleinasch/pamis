import { describe, expect, it } from 'vitest'
import { chooseSuggestions, type Conclusion, type SuggestionCandidate } from './memorySuggestions'

const item = (
  origin: SuggestionCandidate['origin'],
  text: string,
  patch: Partial<SuggestionCandidate> = {}
): SuggestionCandidate => ({ origin, text, project_id: 1, task_id: 12, ...patch })

const choose = (patch: Partial<Conclusion>): string[] =>
  chooseSuggestions({
    concluded: 12,
    closed: [12],
    candidates: [],
    queue: [],
    textsIn: () => [],
    ...patch
  }).map((chosen) => chosen.text)

describe('chooseSuggestions', () => {
  it('correções, achados e decisões, nesta ordem, até 3, com o tipo de cada origem', () => {
    const chosen = chooseSuggestions({
      concluded: 12,
      closed: [12],
      candidates: [
        item('decisao', 'Decisão nova'),
        item('decisao', 'Decisão velha'),
        item('achado', 'Achado novo'),
        item('correcao', 'Correção  nova')
      ],
      queue: [],
      textsIn: () => []
    })
    expect(chosen.map(({ text, kind }) => [text, kind])).toEqual([
      ['Correção nova', 'regra'],
      ['Achado novo', 'regra'],
      ['Decisão nova', 'decisao']
    ])
  })

  it('não repete o que está na fila, na memória do projeto nem entre as candidatas', () => {
    const candidates = [
      item('correcao', 'Datas em UTC'),
      item('achado', 'datas em utc.'),
      item('decisao', 'Já recusada'),
      item('decisao', 'Já é fato'),
      item('decisao', 'Já é fato', { project_id: 2 })
    ]
    const chosen = choose({
      candidates,
      queue: [{ text: 'já recusada.', task_id: null, concluded_id: null }],
      textsIn: (projectId) => (projectId === 1 ? ['Já é **fato**'] : [])
    })
    expect(chosen).toEqual(['Datas em UTC', 'Já é fato'])
  })

  it('senha, texto longo demais e texto sem palavra ficam de fora e não gastam a vez', () => {
    const candidates = [
      item('correcao', 'senha: abacate123'),
      item('correcao', 'x'.repeat(241)),
      item('correcao', '...'),
      item('decisao', 'x'.repeat(240))
    ]
    expect(choose({ candidates })).toEqual(['x'.repeat(240)])
  })

  it('conclusões repetidas da mesma task somam no máximo 3', () => {
    const candidates = ['um', 'dois', 'três'].map((text) => item('decisao', text))
    const row = (text: string): Conclusion['queue'][number] => ({
      text,
      task_id: 12,
      concluded_id: 12
    })
    expect(choose({ candidates, queue: [row('a'), row('b')] })).toEqual(['um'])
    expect(choose({ candidates, queue: [row('a'), row('b'), row('c')] })).toEqual([])
  })

  it('na pai, a filha que fecha de novo respeita o teto dela; a que já estava fechada não conta', () => {
    const queue = ['a', 'b', 'c'].map((text) => ({ text, task_id: 13, concluded_id: 13 }))
    const candidates = [item('achado', 'Da filha', { task_id: 13 }), item('decisao', 'Da pai')]
    expect(choose({ candidates, queue, closed: [13, 12] })).toEqual(['Da pai'])
    expect(choose({ candidates, queue, closed: [12] })).toEqual(['Da filha', 'Da pai'])
    const byParent = queue.map((row) => ({ ...row, concluded_id: 12 }))
    expect(choose({ candidates, queue: byParent })).toEqual([])
  })
})
