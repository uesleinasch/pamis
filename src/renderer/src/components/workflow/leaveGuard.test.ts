import { describe, expect, it } from 'vitest'
import {
  createLeaveGuard,
  createPopDispatcher,
  hashRoute,
  leavesRoute,
  routePath
} from './leaveGuard'

describe('hashRoute e routePath', () => {
  it('tiram a rota do hash, com ou sem o resto da URL', () => {
    expect(hashRoute('#/teams/3?tab=tarefas')).toBe('/teams/3?tab=tarefas')
    expect(hashRoute('file:///opt/app/index.html#/workflows')).toBe('/workflows')
    expect(routePath('#/teams/3?tab=tarefas')).toBe('/teams/3')
    expect(routePath('')).toBe('/')
    expect(routePath('#')).toBe('/')
  })
})

describe('leavesRoute', () => {
  it('só sai quando o caminho muda', () => {
    expect(leavesRoute('#/teams/3', '#/teams/3?member=4')).toBe(false)
    expect(leavesRoute('#/teams/3?member=4', '#/teams/3')).toBe(false)
    expect(leavesRoute('#/workflows/7', '#/workflows')).toBe(true)
    expect(leavesRoute('#/workflows/7', new URL('file:///x#/today'))).toBe(true)
  })

  it('sem URL fica na mesma entrada', () => {
    expect(leavesRoute('#/workflows/7', undefined)).toBe(false)
    expect(leavesRoute('#/workflows/7', null)).toBe(false)
  })
})

describe('createLeaveGuard', () => {
  it('deixa passar a navegação dentro da tela', () => {
    const g = createLeaveGuard('#/teams/3', 2)
    expect(g.navigate('#/teams/3?tab=tarefas')).toBe('pass')
    expect(g.navigate(undefined)).toBe('pass')
  })

  it('pergunta uma vez e ignora as saídas seguintes até o usuário responder', () => {
    const g = createLeaveGuard('#/workflows/7', 2)
    expect(g.navigate('#/workflows')).toBe('ask')
    expect(g.navigate('#/today')).toBe('drop')
    g.settle()
    expect(g.navigate('#/today')).toBe('ask')
  })

  it('desfaz o voltar e engole o popstate da volta', () => {
    const g = createLeaveGuard('#/workflows/7', 5)
    expect(g.pop('#/workflows', 4)).toEqual({ kind: 'revert', delta: -1, ask: true })
    expect(g.pop('#/workflows/7', 5)).toEqual({ kind: 'swallow' })
    expect(g.pop('#/today', 7)).toEqual({ kind: 'revert', delta: 2, ask: false })
  })

  it('acompanha o índice das entradas da própria tela', () => {
    const g = createLeaveGuard('#/teams/3', 1)
    g.moved(2)
    expect(g.pop('#/teams/3', 1)).toEqual({ kind: 'pass' })
    expect(g.pop('#/teams', 0)).toEqual({ kind: 'revert', delta: -1, ask: true })
  })

  it('deixa passar o popstate sem índice conhecido', () => {
    expect(createLeaveGuard('#/teams/3', undefined).pop('#/teams', 0)).toEqual({ kind: 'pass' })
    expect(createLeaveGuard('#/teams/3', 1).pop('#/teams', null)).toEqual({ kind: 'pass' })
  })
})

describe('createPopDispatcher', () => {
  it('chama os guards na ordem e para no primeiro que segura o evento', () => {
    const pops = createPopDispatcher<{ cancelBubble: boolean }>()
    const calls: string[] = []
    const first = (): void => void calls.push('primeiro')
    const holds = (event: { cancelBubble: boolean }): void => {
      calls.push('segura')
      event.cancelBubble = true
    }
    const last = (): void => void calls.push('último')
    pops.add(first)
    pops.add(holds)
    pops.add(last)
    pops.dispatch({ cancelBubble: false })
    expect(calls).toEqual(['primeiro', 'segura'])

    calls.length = 0
    pops.delete(holds)
    pops.dispatch({ cancelBubble: false })
    expect(calls).toEqual(['primeiro', 'último'])
  })

  it('evento já parado não chega a guard nenhum', () => {
    const pops = createPopDispatcher<{ cancelBubble: boolean }>()
    let called = false
    pops.add(() => void (called = true))
    pops.dispatch({ cancelBubble: true })
    expect(called).toBe(false)
  })
})
