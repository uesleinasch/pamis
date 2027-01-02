import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { api, tempDir } from './fixtures'
import { at, e2eApp, edge, isAlive, stepOf, until, type Json } from './harness'

const app = e2eApp()
const { mcp, fail, getRun, waitRun, question, answer, calls, query } = app
const wf = api(mcp, fail)

afterEach(() => wf.cancelAll())

const comando = (command: string, extra: Json = {}): Json => ({
  id: 'testes',
  type: 'comando',
  position: at(280),
  title: 'Rodar testes',
  command,
  ...extra
})

const write = (name: string, nodes: Json[], edges: Json[], dir: string): Promise<number> =>
  wf.write(
    name,
    { nodes: [{ id: 'inicio', type: 'inicio', position: at(0) }, ...nodes], edges },
    { working_dir: dir }
  )

describe('nó Comando', () => {
  it('roda na pasta da execução sem o Claude Code e passa a saída adiante', async () => {
    const dir = tempDir()
    const w = await write(
      'Comando ok',
      [
        comando('pwd; echo "Tests 3 passed"', { output_var: 'suite' }),
        { id: 'rev', type: 'instrucao', position: at(560), prompt: 'Leia: {{no.suite.saida}}' },
        { id: 'fim', type: 'fim', position: at(840) }
      ],
      [edge('inicio', 'testes'), edge('testes', 'rev'), edge('rev', 'fim')],
      dir
    )
    const before = calls().length
    const runId = await wf.run(w)
    const done = await waitRun(runId, 'ok')

    const step = stepOf(done, 'testes')
    expect(step).toMatchObject({
      node_type: 'comando',
      status: 'ok',
      exit_code: 0,
      instruction: 'pwd; echo "Tests 3 passed"',
      output: `${dir}\nTests 3 passed\n`,
      cost_usd: 0
    })
    const launched = calls().slice(before)
    expect(launched).toHaveLength(1)
    expect(launched[0].prompt).toBe(`Leia: ${dir}\nTests 3 passed\n`)
  })

  it('a telemetria da execução traz o Comando com a duração e o código, ao lado do passo do Claude', async () => {
    const w = await write(
      'Comando medido',
      [
        comando('sleep 2; exit 3'),
        {
          id: 'cond',
          type: 'condicao',
          position: at(560),
          condition: { type: 'regra', rule: 'deu_certo' }
        },
        { id: 'rev', type: 'instrucao', position: at(840), prompt: 'Revise' },
        { id: 'fim', type: 'fim', position: at(1120) }
      ],
      [
        edge('inicio', 'testes'),
        edge('testes', 'cond'),
        edge('cond', 'fim', 'sim'),
        edge('cond', 'rev', 'nao'),
        edge('rev', 'fim')
      ],
      tempDir()
    )
    const runId = await wf.run(w)
    await waitRun(runId, 'ok')

    const { rows } = await mcp('workflow_runs', { action: 'telemetry', run_id: runId })
    expect(rows).toEqual([
      expect.objectContaining({
        run_id: runId,
        node_id: 'testes',
        node_type: 'comando',
        status: 'ok',
        exit_code: 3,
        num_turns: 0,
        input_tokens: 0
      }),
      expect.objectContaining({ node_id: 'rev', status: 'ok', exit_code: null, num_turns: 1 })
    ])
    expect((rows as Json[])[0].seconds).toBeGreaterThan(0)
  })

  it('tem pamis-check e pamis-diff no PATH e apaga o plugin do passo no fim', async () => {
    const dir = tempDir()
    const w = await write(
      'Comando com toolset',
      [
        comando(
          'command -v pamis-check; command -v pamis-diff; pamis-check sh -c "exit 0"; echo "codigo $?"'
        ),
        { id: 'fim', type: 'fim', position: at(560) }
      ],
      [edge('inicio', 'testes'), edge('testes', 'fim')],
      dir
    )
    const runId = await wf.run(w)
    const step = stepOf(await waitRun(runId, 'ok'), 'testes')

    const lines = String(step.output).split('\n')
    expect(lines[0]).toMatch(/\/workflow-runs\/\d+\/\d+\.plugin\/bin\/pamis-check$/)
    expect(lines[1]).toMatch(/\/workflow-runs\/\d+\/\d+\.plugin\/bin\/pamis-diff$/)
    expect(lines.at(-2)).toBe('codigo 0')
    expect(existsSync(dirname(dirname(lines[0])))).toBe(false)
  })

  it('código diferente de zero seguido de Condição: passo concluído e a Condição decide', async () => {
    const w = await write(
      'Comando com Condição',
      [
        comando('echo "1 failed"; exit 2'),
        {
          id: 'cond',
          type: 'condicao',
          position: at(560),
          condition: { type: 'regra', rule: 'deu_certo' }
        },
        { id: 'conserta', type: 'instrucao', position: at(840), prompt: 'Corrija: {{anterior}}' },
        { id: 'fim', type: 'fim', position: at(1120) }
      ],
      [
        edge('inicio', 'testes'),
        edge('testes', 'cond'),
        edge('cond', 'fim', 'sim'),
        edge('cond', 'conserta', 'nao'),
        edge('conserta', 'fim')
      ],
      tempDir()
    )
    const done = await waitRun(await wf.run(w), 'ok')

    expect(stepOf(done, 'testes')).toMatchObject({
      status: 'ok',
      exit_code: 2,
      output: '1 failed\n',
      error: 'O comando saiu com o código 2.'
    })
    expect(stepOf(done, 'cond').output).toBe('nao')
    expect(stepOf(done, 'conserta').output).toBe('ECO: Corrija: 1 failed\n')
  })

  it('código diferente de zero sem Condição depois: passo e execução falham', async () => {
    const w = await write(
      'Comando falha',
      [comando('exit 1'), { id: 'fim', type: 'fim', position: at(560) }],
      [edge('inicio', 'testes'), edge('testes', 'fim')],
      tempDir()
    )
    const done = await waitRun(await wf.run(w), 'falhou')
    expect(stepOf(done, 'testes')).toMatchObject({ status: 'falhou', exit_code: 1 })
    expect(done.error).toBe('O comando saiu com o código 1.')
  })

  it('comando destrutivo não roda sozinho: pede permissão no Feed a cada vez', async () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'dist'))
    const w = await write(
      'Comando destrutivo',
      [comando('rm -rf dist && echo limpou'), { id: 'fim', type: 'fim', position: at(560) }],
      [edge('inicio', 'testes'), edge('testes', 'fim')],
      dir
    )

    const denied = await wf.run(w)
    const first = await question(denied)
    expect(first).toMatchObject({
      kind: 'permissao',
      permission_tool: 'Bash',
      permission_rule: null
    })
    expect(String(first.permission_input)).toContain('rm -rf dist')
    expect(existsSync(join(dir, 'dist'))).toBe(true)
    await answer(first.id, 'negar')
    const refused = await waitRun(denied, 'falhou')
    expect(stepOf(refused, 'testes')).toMatchObject({
      status: 'falhou',
      exit_code: null,
      error: 'Você negou o comando.'
    })
    expect(existsSync(join(dir, 'dist'))).toBe(true)

    const allowed = await wf.run(w)
    await answer((await question(allowed)).id, 'permitir')
    const done = await waitRun(allowed, 'ok')
    expect(stepOf(done, 'testes')).toMatchObject({ exit_code: 0, output: 'limpou\n' })
    expect(existsSync(join(dir, 'dist'))).toBe(false)
  })

  it('cancelar a execução mata o comando e o que ele deixou em segundo plano', async () => {
    const dir = tempDir()
    const w = await write(
      'Comando longo',
      [comando('sleep 60 & echo $! > filho; wait'), { id: 'fim', type: 'fim', position: at(560) }],
      [edge('inicio', 'testes'), edge('testes', 'fim')],
      dir
    )
    const runId = await wf.run(w)
    const file = join(dir, 'filho')
    const child = await until('o pid do filho', async () =>
      existsSync(file) ? Number(readFileSync(file, 'utf8')) : null
    )
    const [{ pid }] = query('SELECT pid FROM workflow_run_steps WHERE run_id = ?', [runId])
    expect(pid).toBeGreaterThan(0)
    expect(isAlive(child)).toBe(true)

    await wf.cancel(runId)
    const done = await waitRun(runId, 'cancelada')
    expect(stepOf(done, 'testes')).toMatchObject({ status: 'cancelada', exit_code: null })
    await until('o filho morrer', async () => !isAlive(child))
    expect(isAlive(pid)).toBe(false)
    expect((await getRun(runId)).status).toBe('cancelada')
  })
})
