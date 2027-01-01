import { execFileSync, spawnSync, type SpawnSyncReturns } from 'child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { dirname, join } from 'path'
import { afterAll, describe, expect, it } from 'vitest'
import cliPath from './stepToolsetCli?modulePath'
import {
  CHECK_MAX_LINES,
  checkExitCode,
  checkReport,
  diffBaseRefusal,
  diffSummary,
  parseNumstat,
  relevantLines,
  toolsetPluginFiles,
  TOOLSET_SKILL
} from './stepToolset'
import { dangerousCommand } from '@shared/dangerousCommand'
import { skillPluginFiles, toolsetPath } from './workflowRunPlan'
import { runCommand } from './stepCommand'

const fixture = (name: string): string =>
  readFileSync(join(__dirname, '__fixtures__', 'step-toolset', `${name}.txt`), 'utf8')

const report = (name: string, code: number, command = ['npm', 'test']): string =>
  checkReport({ command, code, signal: null, ms: 4210, output: fixture(name) })

describe('relevantLines com saídas reais', () => {
  it('tsc pelo npm: só as linhas de erro, sem o cabeçalho do npm', () => {
    expect(relevantLines(fixture('npm-tsc'))).toEqual([
      "src/soma.ts(4,35): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
      "src/soma.ts(5,7): error TS2322: Type 'number' is not assignable to type 'string'."
    ])
  })

  it('vitest: teste que falhou, o erro, onde e o placar; sem log nem trecho de código', () => {
    expect(relevantLines(fixture('vitest'))).toEqual([
      '     × soma negativos 3ms',
      '     × lança com texto 1ms',
      ' FAIL  src/soma.test.ts > soma > soma negativos',
      'AssertionError: expected -3 to be -4 // Object.is equality',
      ' ❯ src/soma.test.ts:8:26',
      ' FAIL  src/soma.test.ts > soma > lança com texto',
      'AssertionError: expected [Function] to throw an error',
      ' ❯ src/soma.test.ts:12:30',
      ' Test Files  1 failed (1)',
      '      Tests  2 failed | 1 passed (3)'
    ])
  })

  it('eslint: o arquivo antes dos erros, sem os avisos', () => {
    expect(relevantLines(fixture('eslint'))).toEqual([
      '/work/proj/src/lixo.ts',
      "  2:7   error    'naoUsada' is assigned a value but never used     @typescript-eslint/no-unused-vars",
      '  3:22  error    Unexpected any. Specify a different type          @typescript-eslint/no-explicit-any',
      '✖ 3 problems (2 errors, 1 warning)'
    ])
  })

  it('npm sem o script: o motivo, sem o caminho do log', () => {
    expect(relevantLines(fixture('npm-missing'))).toEqual([
      'npm error Missing script: "nada"',
      'npm error To see a list of scripts, run:'
    ])
  })

  it('tira cores ANSI e repete uma linha igual uma vez só', () => {
    const out = '\x1b[31merror TS1005: x\x1b[0m\nerror TS1005: x\n'
    expect(relevantLines(out)).toEqual(['error TS1005: x'])
  })
})

describe('checkReport', () => {
  it('falha com padrão: comando, código, duração e só os erros', () => {
    expect(report('npm-tsc', 2, ['npm', 'run', 'typecheck'])).toBe(
      [
        '$ npm run typecheck',
        'falhou · código 2 · 4.2 s',
        "src/soma.ts(4,35): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
        "src/soma.ts(5,7): error TS2322: Type 'number' is not assignable to type 'string'."
      ].join('\n')
    )
  })

  it('sucesso: o fim da saída, curto', () => {
    expect(report('vitest-ok', 0)).toBe(
      [
        '$ npm test',
        'ok · código 0 · 4.2 s',
        ' RUN  v4.1.10 /work/proj',
        ' Test Files  1 passed (1)',
        '      Tests  3 passed (3)',
        '   Start at  16:19:10',
        '   Duration  111ms (transform 25ms, setup 0ms, import 32ms, tests 5ms, environment 0ms)'
      ].join('\n')
    )
  })

  it('falha sem padrão conhecido: o fim da saída', () => {
    const output = Array.from({ length: 30 }, (_, i) => `linha ${i + 1}`).join('\n')
    const text = checkReport({ command: ['make'], code: 3, signal: null, ms: 100, output })
    const lines = text.split('\n')
    expect(lines.slice(0, 3)).toEqual([
      '$ make',
      'falhou · código 3 · 0.1 s',
      'sem padrão de erro conhecido; fim da saída (15 de 30 linhas):'
    ])
    expect(lines.slice(3)).toEqual(Array.from({ length: 15 }, (_, i) => `linha ${i + 16}`))
  })

  it('muitos erros: corta no limite e diz quantos ficaram de fora', () => {
    const output = Array.from({ length: 50 }, (_, i) => `a.ts(${i},1): error TS1: e${i}`).join('\n')
    const lines = checkReport({ command: ['tsc'], code: 2, signal: null, ms: 0, output }).split(
      '\n'
    )
    expect(lines).toHaveLength(2 + CHECK_MAX_LINES + 1)
    expect(lines.at(-1)).toBe('… mais 10 linhas de erro (50 linhas na saída)')
  })

  it('morto por sinal e argumentos com espaço aparecem como no shell', () => {
    const text = checkReport({
      command: ['npx', 'vitest', 'run', '-t', 'nome do caso'],
      code: null,
      signal: 'SIGTERM',
      ms: 1500,
      output: ''
    })
    expect(text.split('\n').slice(0, 2)).toEqual([
      "$ npx vitest run -t 'nome do caso'",
      'falhou · morto por SIGTERM · 1.5 s'
    ])
  })

  it('código de saída: o do comando; sinal vira 128 + número', () => {
    expect(checkExitCode(0, null)).toBe(0)
    expect(checkExitCode(2, null)).toBe(2)
    expect(checkExitCode(null, 15)).toBe(143)
    expect(checkExitCode(null, null)).toBe(1)
  })
})

describe('pamis-diff puro', () => {
  it('lê o numstat, com binário sem contagem', () => {
    expect(parseNumstat('3\t1\tsrc/a.ts\n-\t-\timg/logo.png\n\n')).toEqual([
      { path: 'src/a.ts', added: 3, removed: 1 },
      { path: 'img/logo.png', added: null, removed: null }
    ])
  })

  it('resume por pasta, sem o conteúdo', () => {
    const files = [
      ...parseNumstat('10\t2\tsrc/main/b.ts\n5\t0\tsrc/main/a.ts\n1\t1\tREADME.md'),
      { path: 'docs/novo.md', added: null, removed: null, untracked: true }
    ]
    expect(diffSummary('origin/production (abc1234)', files)).toBe(
      [
        'base origin/production (abc1234) · 4 arquivos · +16 −3',
        './ · 1 arquivo · +1 −1',
        '  README.md +1 −1',
        'docs/ · 1 arquivo · +0 −0',
        '  novo.md novo, não rastreado',
        'src/main/ · 2 arquivos · +15 −2',
        '  b.ts +10 −2',
        '  a.ts +5 −0'
      ].join('\n')
    )
  })

  it('sem mudança diz isso; base que parece opção é recusada', () => {
    expect(diffSummary('main (abc1234)', [])).toBe('base main (abc1234) · nenhuma mudança')
    expect(diffBaseRefusal('--output=/tmp/x')).toBe('base inválida: --output=/tmp/x')
    expect(diffBaseRefusal('origin/main')).toBeNull()
  })
})

describe('plugin do passo', () => {
  it('leva os scripts executáveis e a skill, e a skill local de mesmo nome ganha sufixo', () => {
    const files = skillPluginFiles(
      [
        {
          id: 7,
          name: 'Pamis Ferramentas',
          description: 'x',
          body: 'y',
          source: 'local'
        } as Parameters<typeof skillPluginFiles>[0][number]
      ],
      toolsetPluginFiles('/opt/Pamis App/pamis', '/app.asar/out/cli.js')
    )
    expect(files.map((f) => f.path)).toEqual([
      join('.claude-plugin', 'plugin.json'),
      'bin/pamis-check',
      'bin/pamis-diff',
      `skills/${TOOLSET_SKILL}/SKILL.md`,
      join('skills', `${TOOLSET_SKILL}-7`, 'SKILL.md')
    ])
    const check = files.find((f) => f.path === 'bin/pamis-check')
    expect(check?.mode).toBe(0o755)
    expect(check?.content).toBe(
      '#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec \'/opt/Pamis App/pamis\' /app.asar/out/cli.js check "$@"\n'
    )
    expect(files[3].content).toContain(`name: ${TOOLSET_SKILL}\n`)
    expect(files[3].content).not.toContain('!`')
  })

  it('o guarda de comando enxerga o comando dentro do pamis-check', () => {
    expect(dangerousCommand('pamis-check git push --force origin main')).toBe('git push --force')
    expect(dangerousCommand('pamis-check rm -rf dist')).toBe('rm -r')
    expect(dangerousCommand('pamis-check npm run typecheck')).toBeNull()
  })
})

describe('scripts de verdade', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pamis-toolset-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))
  const plugin = join(dir, 'plugin')
  for (const f of toolsetPluginFiles(process.execPath, cliPath)) {
    mkdirSync(dirname(join(plugin, f.path)), { recursive: true })
    writeFileSync(join(plugin, f.path), f.content)
    if (f.mode) chmodSync(join(plugin, f.path), f.mode)
  }
  const run = (tool: string, args: string[], cwd = dir): SpawnSyncReturns<string> =>
    spawnSync(join(plugin, 'bin', tool), args, { cwd, encoding: 'utf8' })

  it('pamis-check devolve o código do comando e só o erro', () => {
    const script = join(dir, 'falha.js')
    writeFileSync(
      script,
      "console.log('ruído 1'); console.log('ruído 2'); console.error('x.ts(1,1): error TS2304: nome'); process.exit(3)"
    )
    const r = run('pamis-check', ['node', script])
    expect(r.status).toBe(3)
    expect(r.stdout.split('\n').slice(2)).toEqual(['x.ts(1,1): error TS2304: nome', ''])
  })

  it('o nó Comando acha pamis-check e pamis-diff pelo PATH do passo', async () => {
    const command = (text: string): ReturnType<typeof runCommand> =>
      runCommand({
        command: text,
        cwd: dir,
        env: { ...process.env, PATH: toolsetPath(plugin, process.env.PATH ?? '') },
        signal: new AbortController().signal
      })

    const found = await command('command -v pamis-check; command -v pamis-diff')
    expect(found.output).toBe(
      `${join(plugin, 'bin', 'pamis-check')}\n${join(plugin, 'bin', 'pamis-diff')}\n`
    )
    const checked = await command(
      'pamis-check node -e "console.error(\'x.ts(1,1): error TS1: y\'); process.exit(4)"'
    )
    expect(checked.exitCode).toBe(4)
    expect(checked.output).toContain('x.ts(1,1): error TS1: y')
  })

  it('pamis-check não passa ELECTRON_RUN_AS_NODE ao comando', () => {
    const r = run('pamis-check', [
      'node',
      '-e',
      'process.exit(process.env.ELECTRON_RUN_AS_NODE ? 9 : 0)'
    ])
    expect(r.status).toBe(0)
  })

  it('pamis-check com comando que não existe sai com 127', () => {
    expect(run('pamis-check', ['comando-que-nao-existe-pamis']).status).toBe(127)
    expect(run('pamis-check', []).status).toBe(2)
  })

  it('pamis-diff resume a branch contra a base, com o que não foi commitado', () => {
    const repo = join(dir, 'repo')
    mkdirSync(repo)
    const git = (...a: string[]): string =>
      execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], {
        cwd: repo,
        encoding: 'utf8'
      })
    git('init', '-q', '-b', 'main')
    writeFileSync(join(repo, 'a.txt'), 'um\n')
    git('add', '.')
    git('commit', '-qm', 'base')
    git('switch', '-qc', 'feature/x')
    mkdirSync(join(repo, 'src'))
    writeFileSync(join(repo, 'src', 'b.ts'), 'x\ny\n')
    git('add', '.')
    git('commit', '-qm', 'b')
    writeFileSync(join(repo, 'a.txt'), 'dois\n')
    writeFileSync(join(repo, 'solto.md'), 'z\n')
    const r = run('pamis-diff', ['main'], repo)
    expect(r.status).toBe(0)
    const sha = git('rev-parse', '--short=7', 'main').trim()
    expect(r.stdout).toBe(
      [
        `base main (${sha}) · 3 arquivos · +3 −1`,
        './ · 2 arquivos · +1 −1',
        '  a.txt +1 −1',
        '  solto.md novo, não rastreado',
        'src/ · 1 arquivo · +2 −0',
        '  b.ts +2 −0',
        ''
      ].join('\n')
    )
    expect(run('pamis-diff', ['--output=x'], repo).status).toBe(2)
  })
})
