import { describe, expect, it } from 'vitest'
import { stepTime, sumTime } from './stepTime'

const at = (s: number): string => new Date(Date.UTC(2026, 0, 1, 0, 0, s)).toISOString()
const init = (s: number): object => ({
  type: 'system',
  subtype: 'init',
  model: 'claude-opus-5-6',
  written_at: at(s)
})
const use = (s: number, id: string, name: string, input = {}): object => ({
  type: 'assistant',
  timestamp: at(s),
  message: { content: [{ type: 'tool_use', id, name, input }] }
})
const result = (s: number, id: string): object => ({
  type: 'user',
  timestamp: at(s),
  message: { content: [{ type: 'tool_result', tool_use_id: id }] }
})
const note = (s: number, kind: string): object => ({
  type: 'pamis',
  note: kind,
  text: 'x',
  timestamp: at(s)
})
const log = (...events: object[]): string => events.map((e) => JSON.stringify(e)).join('\n')
const seconds = (raw: string, until?: number): number[] =>
  Object.values(stepTime(raw, until).parts).map((ms) => ms / 1000)

describe('stepTime', () => {
  it('separa modelo, comando, equipe e pergunta ao usuário, e a soma fecha com o relógio', () => {
    const raw = log(
      init(0),
      use(5, 'a', 'Bash', { command: 'npm test' }),
      result(25, 'a'),
      use(30, 'b', 'mcp__pamis__delegate_to_member'),
      result(90, 'b'),
      use(92, 'c', 'mcp__pamis__ask_user'),
      result(102, 'c')
    )
    expect(seconds(raw)).toEqual([12, 20, 60, 10])
    expect(stepTime(raw).bash).toBe(20_000)
    expect(stepTime(raw).model).toBe('claude-opus-5-6')
  })

  it('delegação estacionada: do fim do processo ao relançamento o tempo é da equipe', () => {
    const say = (s: number): object => ({
      type: 'assistant',
      timestamp: at(s),
      message: { content: [{ type: 'text', text: 'ok' }] }
    })
    const end = { type: 'result', subtype: 'success', total_cost_usd: 0.01 }
    const parked = [
      init(0),
      use(1, 'a', 'mcp__pamis__delegate_to_member'),
      result(50, 'a'),
      say(52),
      end
    ]
    expect(seconds(log(...parked, init(200), say(210), end))).toEqual([13, 0, 197, 0])
    expect(seconds(log(...parked), Date.parse(at(100)))).toEqual([3, 0, 97, 0])
    expect(stepTime(log(...parked), Date.parse(at(100))).now?.kind).toBe('team')
  })

  it('comandos em paralelo contam uma vez só', () => {
    const raw = log(
      init(0),
      use(1, 'a', 'Bash'),
      use(1, 'b', 'Read'),
      result(5, 'b'),
      result(11, 'a')
    )
    expect(seconds(raw)).toEqual([1, 10, 0, 0])
  })

  it('a espera pela permissão é do usuário, não do comando', () => {
    const raw = log(
      init(0),
      use(1, 'a', 'Bash'),
      note(2, 'permission'),
      note(42, 'answered'),
      result(45, 'a')
    )
    expect(seconds(raw)).toEqual([1, 4, 0, 40])
  })

  it('processo relançado depois da resposta: o intervalo é do usuário e a ferramenta morta fecha', () => {
    const raw = log(
      init(0),
      use(1, 'a', 'Bash'),
      note(1, 'permission'),
      note(61, 'answered'),
      init(61),
      use(66, 'b', 'Read'),
      result(67, 'b')
    )
    expect(seconds(raw)).toEqual([6, 1, 0, 60])
  })

  it('o tempo parado no limite de turnos, até o usuário retomar, não conta', () => {
    const end = { type: 'result', written_at: at(10) }
    const stopped = [init(0), use(5, 'a', 'Bash'), result(8, 'a'), end, note(900, 'resumed')]
    expect(seconds(log(...stopped))).toEqual([5, 3, 0, 0])
    const again = [init(902), use(905, 'b', 'Read'), result(906, 'b')]
    expect(seconds(log(...stopped, ...again))).toEqual([10, 4, 0, 0])
  })

  it('mensagem de subagente, linha cortada e nota antiga sem hora não entram na conta', () => {
    const raw = [
      '{"type":"assis',
      log(
        init(0),
        use(1, 'a', 'Agent'),
        { ...use(3, 'x', 'mcp__pamis__ask_user'), parent_tool_use_id: 'a' },
        { type: 'pamis', note: 'permission', text: 'x' },
        result(9, 'a')
      )
    ].join('\n')
    expect(seconds(raw)).toEqual([1, 8, 0, 0])
  })

  it('diz o que o passo faz agora e desde quando, e conta até o instante pedido', () => {
    const raw = log(init(0), use(5, 'a', 'Bash', { command: 'npm test' }))
    const time = stepTime(raw, Date.parse(at(35)))
    expect(time.now).toEqual({
      kind: 'tools',
      tool: 'Bash',
      command: 'npm test',
      since: Date.parse(at(5))
    })
    expect(time.parts.tools).toBe(30_000)
    expect(stepTime('').now).toBeNull()
  })

  it('soma os passos', () => {
    const one = { model: 1, tools: 2, team: 3, user: 4 }
    expect(sumTime([one, one])).toEqual({ model: 2, tools: 4, team: 6, user: 8 })
    expect(sumTime([])).toEqual({ model: 0, tools: 0, team: 0, user: 0 })
  })
})
