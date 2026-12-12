import { describe, expect, it } from 'vitest'
import { LIMITS, TRUNCATION_MARK } from './limits'
import { runScript, type RunResult, type ScriptError } from './sandbox'

const noApi = { api: {} }

function errorOf(r: RunResult): ScriptError {
  if (r.ok) throw new Error(`esperava erro, veio ${JSON.stringify(r.result)}`)
  return r.error
}

describe('runScript', () => {
  it('devolve o valor do return', async () => {
    const r = await runScript('return 1 + 1', noApi)
    expect(r).toMatchObject({ ok: true, result: 2, logs: [], calls: [], truncated: false })
  })

  it('sem return devolve null', async () => {
    expect(await runScript('const a = 1', noApi)).toMatchObject({ ok: true, result: null })
  })

  it('await de função injetada, com args e resultado em JSON', async () => {
    const seen: unknown[] = []
    const api = {
      get_task: async (args: unknown) => {
        seen.push(args)
        return { id: (args as { id: number }).id, name: 'x' }
      }
    }
    const r = await runScript(
      'const [a, b] = await Promise.all([pamis.get_task({ id: 1 }), pamis.get_task({ id: 2 })]); return [a.name, b.id]',
      { api }
    )
    expect(r).toMatchObject({ ok: true, result: ['x', 2] })
    expect(seen).toEqual([{ id: 1 }, { id: 2 }])
    expect(r.calls).toHaveLength(2)
    expect(r.calls[0]).toMatchObject({ tool: 'get_task', ok: true })
    expect(r.calls[0].pending).toBeUndefined()
  })

  it('erro da tool vira exceção com code e data, que o script pode capturar', async () => {
    const api = {
      delete_tasks: async () => {
        throw Object.assign(new Error('confirme'), {
          code: 'needs_confirmation',
          data: { confirm_token: 't' }
        })
      }
    }
    const r = await runScript(
      'try { await pamis.delete_tasks({ ids: [1] }) } catch (e) { return [e.name, e.code, e.data.confirm_token, e.message] }',
      { api }
    )
    expect(r).toMatchObject({
      ok: true,
      result: ['PamisError', 'needs_confirmation', 't', 'confirme']
    })
    expect(r.calls[0]).toMatchObject({
      tool: 'delete_tasks',
      ok: false,
      code: 'needs_confirmation'
    })
  })

  it('erro da tool sem catch encerra a execução com o code e o data dela', async () => {
    const api = {
      delete_tasks: async () => {
        throw Object.assign(new Error('confirme'), {
          code: 'needs_confirmation',
          data: { confirm_token: 't', preview: { count: 2 } }
        })
      }
    }
    const e = errorOf(await runScript('await pamis.delete_tasks({ ids: [1] })', { api }))
    expect(e).toMatchObject({
      code: 'needs_confirmation',
      name: 'PamisError',
      message: 'confirme',
      data: { confirm_token: 't', preview: { count: 2 } }
    })
  })

  it('captura console.log e os outros níveis', async () => {
    const r = await runScript("console.log('a', { b: 1 }); console.warn('c'); return 0", noApi)
    expect(r.logs).toEqual(['a {"b":1}', '[warn] c'])
  })

  it('erro de sintaxe', async () => {
    const e = errorOf(await runScript('return (', noApi))
    expect(e).toMatchObject({ code: 'script_error', name: 'SyntaxError' })
  })

  it('exceção traz a linha', async () => {
    const e = errorOf(await runScript("const a = 1\n\nthrow new TypeError('ruim')", noApi))
    expect(e).toMatchObject({ code: 'script_error', name: 'TypeError', message: 'ruim', line: 3 })
    expect(e.stack).toContain('script.js:3')
  })

  it('laço infinito corta por CPU', async () => {
    const started = Date.now()
    const e = errorOf(await runScript('while (true) {}', noApi))
    expect(e.code).toBe('timeout')
    expect(e.message).toContain('CPU')
    expect(Date.now() - started).toBeLessThan(LIMITS.sliceCpuMs + 1500)
  })

  it('try/catch não segura o corte por CPU', async () => {
    const e = errorOf(await runScript('for (;;) { try { while (true) {} } catch {} }', noApi))
    expect(e.code).toBe('timeout')
  })

  // O QuickJS só confere o corte a cada ~10 000 passos: com operação nativa pesada por volta, quem
  // corta é o main, depois da folga, e ele precisa seguir respondendo enquanto o script roda.
  it.each([
    ["'x'.repeat", "for (;;) 'x'.repeat(8 * 1024 * 1024)"],
    [
      'JSON.stringify',
      'const a = Array.from({ length: 1e6 }, (_, i) => i); for (;;) JSON.stringify(a)'
    ]
  ])('laço com %s por volta corta por CPU sem travar o main', async (_, code) => {
    let lastTick = Date.now()
    let maxGap = 0
    const ticker = setInterval(() => {
      maxGap = Math.max(maxGap, Date.now() - lastTick)
      lastTick = Date.now()
    }, 10)
    const started = Date.now()
    const e = errorOf(await runScript(code, noApi))
    clearInterval(ticker)
    maxGap = Math.max(maxGap, Date.now() - lastTick)
    expect(e).toMatchObject({ code: 'timeout', message: expect.stringContaining('CPU') })
    expect(Date.now() - started).toBeLessThan(LIMITS.sliceCpuMs + LIMITS.cpuGraceMs + 1000)
    expect(maxGap).toBeLessThan(250)
  })

  it('CPU somada entre as chamadas corta no total', async () => {
    const api = { ping: async () => 1 }
    const started = Date.now()
    const e = errorOf(
      await runScript(
        `for (;;) { await pamis.ping(); const t = Date.now(); while (Date.now() - t < ${LIMITS.sliceCpuMs * 0.8}) {} }`,
        { api }
      )
    )
    expect(e).toMatchObject({ code: 'timeout', message: expect.stringContaining('CPU') })
    expect(Date.now() - started).toBeGreaterThanOrEqual(LIMITS.totalCpuMs)
    expect(Date.now() - started).toBeLessThan(LIMITS.totalCpuMs + 1500)
  }, 15_000)

  it('relógio total corta tool que não responde', async () => {
    const api = { feed: () => new Promise<never>(() => {}) }
    const r = await runScript('await pamis.feed({}); return 1', { api, timeoutMs: 200 })
    expect(errorOf(r).code).toBe('timeout')
    expect(r.calls).toEqual([{ tool: 'feed', ok: false, pending: true }])
  })

  it('alocação gigante corta por memória', async () => {
    const once = errorOf(await runScript('new ArrayBuffer(100 * 1024 * 1024)', noApi))
    expect(once.code).toBe('limit')
    const growing = errorOf(
      await runScript('const a = []; for (;;) a.push(new ArrayBuffer(8 * 1024 * 1024))', noApi)
    )
    expect(growing.code).toBe('limit')
  }, 15_000)

  it('recursão infinita é stack overflow', async () => {
    const e = errorOf(await runScript('const f = () => f(); f()', noApi))
    expect(e.code).toBe('script_error')
    expect(e.message).toMatch(/stack/i)
  })

  it('estouro da pilha nativa no parser vira stack overflow e não afeta a próxima execução', async () => {
    const e = errorOf(
      await runScript("return eval('('.repeat(100000) + '1' + ')'.repeat(100000))", noApi)
    )
    expect(e).toMatchObject({
      code: 'script_error',
      message: expect.stringMatching(/stack overflow/)
    })
    expect(await runScript('return 1', noApi)).toMatchObject({ ok: true, result: 1 })
  })

  it('não alcança require, process, fetch nem o host', async () => {
    const r = await runScript(
      `return [typeof require, typeof process, typeof fetch, typeof setTimeout, typeof call, typeof log,
        (() => { try { return typeof globalThis.constructor.constructor('return process')() } catch (e) { return e.name } })()]`,
      noApi
    )
    expect(r).toMatchObject({ ok: true, result: [...Array(6).fill('undefined'), 'ReferenceError'] })
    const imp = await runScript("await import('fs'); return 1", noApi)
    expect(imp.ok).toBe(false)
  })

  it('a 51ª chamada falha com limit', async () => {
    const api = { ping: async () => 1 }
    const r = await runScript(
      `for (let i = 0; i < ${LIMITS.maxCalls}; i++) await pamis.ping()
       try { await pamis.ping() } catch (e) { return e.code }`,
      { api }
    )
    expect(r).toMatchObject({ ok: true, result: 'limit' })
    expect(r.calls).toHaveLength(LIMITS.maxCalls + 1)
    expect(r.calls.at(-1)).toMatchObject({ ok: false, code: 'limit' })
  })

  it('trunca a saída grande', async () => {
    const r = await runScript(`return 'x'.repeat(${LIMITS.maxResultChars})`, noApi)
    expect(r.ok && r.truncated).toBe(true)
    expect(r.ok && (r.result as string)).toContain(TRUNCATION_MARK)
  })

  it('trunca o log', async () => {
    const r = await runScript(
      "for (let i = 0; i < 1000; i++) console.log('linha ' + i); return 1",
      noApi
    )
    expect(r.truncated).toBe(true)
    expect(r.logs.at(-1)).toBe(TRUNCATION_MARK)
  })

  it('contexto novo a cada execução', async () => {
    await runScript('globalThis.vazou = 1; return 1', noApi)
    expect(await runScript('return typeof vazou', noApi)).toMatchObject({
      ok: true,
      result: 'undefined'
    })
  })

  it('promise que nunca resolve sem tool pendente falha na hora', async () => {
    const e = errorOf(await runScript('await new Promise(() => {})', noApi))
    expect(e.code).toBe('script_error')
  })

  it('recusa além do teto de execuções simultâneas', async () => {
    let release = (): void => {}
    const gate = new Promise<void>((r) => (release = r))
    const api = { wait: () => gate }
    const held = Array.from({ length: LIMITS.maxConcurrent }, () =>
      runScript('await pamis.wait()', { api })
    )
    await new Promise((r) => setTimeout(r, 20))
    expect(errorOf(await runScript('return 1', noApi)).code).toBe('app_state')
    release()
    await Promise.all(held)
    expect((await runScript('return 1', noApi)).ok).toBe(true)
  })

  it('200 execuções seguidas, com timeout e tool pendente, não quebram o sandbox', async () => {
    const api = { never: () => new Promise<never>(() => {}), ok: async () => 1 }
    for (let i = 0; i < 200; i++) {
      const code = i % 2 ? 'await pamis.never()' : 'return await pamis.ok()'
      const r = await runScript(code, { api, timeoutMs: i % 2 ? 5 : undefined })
      expect(r.ok).toBe(i % 2 === 0)
    }
  }, 30_000)
})
