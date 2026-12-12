#!/usr/bin/env node
// Uso: node scripts/run-tests.mjs <unit|e2e|ui> [--coverage] [-- argumentos extras do runner]
// Roda a suíte com reporter JSON e imprime só o resumo: regressões, falhas esperadas (achado aberto
// em scripts/known-failures.json, id entre colchetes no nome do teste) e achados que já passam.
import { spawnSync } from 'node:child_process'
import { stripVTControlCharacters } from 'node:util'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { resolve, relative } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const [suite, ...rest] = process.argv.slice(2)
const dash = rest.indexOf('--')
const flags = dash >= 0 ? rest.slice(0, dash) : rest
const extra = dash >= 0 ? rest.slice(dash + 1) : []
const coverage = flags.includes('--coverage')
const outDir = resolve(root, '.test-results')
const out = resolve(outDir, `${suite}.json`)
mkdirSync(outDir, { recursive: true })
rmSync(out, { force: true })

function run(cmd, args, env = {}) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    env: { ...process.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024
  })
  return { status: r.status ?? 1, log: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}

function build() {
  const b = run('npx', ['electron-vite', 'build', ...(coverage ? ['--sourcemap'] : [])])
  if (b.status !== 0) {
    console.error(`build falhou:\n${b.log.slice(-4000)}`)
    process.exit(1)
  }
}

let result
if (suite === 'unit') {
  const cov = coverage ? ['--coverage'] : []
  result = run('npx', ['vitest', 'run', '--reporter=json', `--outputFile=${out}`, ...cov, ...extra])
} else if (suite === 'e2e') {
  build()
  result = run(
    'npx',
    [
      'vitest',
      'run',
      '--config',
      'vitest.e2e.config.ts',
      '--reporter=json',
      `--outputFile=${out}`,
      ...extra
    ],
    coverage ? { PAMIS_COVERAGE: resolve(root, 'coverage/e2e') } : {}
  )
} else if (suite === 'ui') {
  build()
  // Com xvfb as janelas do app não abrem na tela de quem roda a suíte.
  const xvfb = run('which', ['xvfb-run']).status === 0
  const cmd = ['npx', 'playwright', 'test', '--reporter=json', ...extra]
  result = run(xvfb ? 'xvfb-run' : cmd[0], xvfb ? ['-a', ...cmd] : cmd.slice(1), {
    PLAYWRIGHT_JSON_OUTPUT_NAME: out,
    ...(coverage ? { PAMIS_COVERAGE: resolve(root, 'coverage/ui') } : {})
  })
} else {
  console.error('Uso: node scripts/run-tests.mjs <unit|e2e|ui> [--coverage] [-- args]')
  process.exit(2)
}

if (!existsSync(out)) {
  console.error(
    `O runner não gerou ${relative(root, out)} (código ${result.status}):\n${result.log.slice(-4000)}`
  )
  process.exit(1)
}

// Resultado comum: { file, name, ok, error }
function fromVitest(json) {
  return json.testResults.flatMap((file) =>
    file.assertionResults
      .filter((t) => t.status === 'passed' || t.status === 'failed')
      .map((t) => ({
        file: relative(root, file.name),
        name: t.fullName,
        ok: t.status === 'passed',
        error: t.failureMessages?.[0] ?? ''
      }))
      .concat(
        file.status === 'failed' && !file.assertionResults.length
          ? [
              {
                file: relative(root, file.name),
                name: '(arquivo)',
                ok: false,
                error: file.message ?? ''
              }
            ]
          : []
      )
  )
}

function fromPlaywright(json) {
  const tests = []
  const walk = (suiteNode, titles) => {
    for (const spec of suiteNode.specs ?? []) {
      for (const t of spec.tests ?? []) {
        const last = t.results?.at(-1)
        if (!last || last.status === 'skipped') continue
        tests.push({
          file: spec.file,
          name: [...titles, spec.title].filter(Boolean).join(' › '),
          ok: t.status === 'expected' || t.status === 'flaky',
          error: (last.errors ?? [last.error]).map((e) => e?.message ?? '').join('\n'),
          where: last.error?.location ?? last.errors?.[0]?.location,
          log: last.attachments?.find((a) => a.name === 'log do app')?.body
        })
      }
    }
    for (const child of suiteNode.suites ?? []) walk(child, [...titles, child.title])
  }
  for (const s of json.suites ?? []) walk(s, [])
  for (const e of json.errors ?? [])
    tests.push({
      file: '(global)',
      name: '(erro)',
      ok: false,
      error: e.message ?? '',
      where: e.location
    })
  return tests
}

const json = JSON.parse(readFileSync(out, 'utf8'))
const tests = suite === 'ui' ? fromPlaywright(json) : fromVitest(json)
const open = new Set(
  JSON.parse(readFileSync(resolve(root, 'scripts/known-failures.json'), 'utf8')).open
)
const idsOf = (name) => [...name.matchAll(/\[([A-Z][A-Z0-9]*-\d+)\]/g)].map((m) => m[1])
// Até a 1ª linha do "Call log": Expected/Received e os erros de cada operação interrompida.
const head = (s) =>
  stripVTControlCharacters(s)
    .split(/\n\s*Call log:/)[0]
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8)
    .map((l) => l.slice(0, 600))
    .join('\n            ')

const regressions = []
const expected = []
const fixed = []
for (const t of tests) {
  const known = idsOf(t.name).filter((id) => open.has(id))
  if (!t.ok && known.length) expected.push(t)
  else if (!t.ok) regressions.push(t)
  else if (known.length) fixed.push(t)
}

const passed = tests.filter((t) => t.ok).length
console.log(
  `${suite}: ${tests.length} testes, ${passed} ok, ${regressions.length} regressões, ${expected.length} falhas esperadas (achado aberto)`
)
for (const t of regressions) {
  const at = t.where ? ` @ ${relative(root, t.where.file)}:${t.where.line}` : ''
  console.log(`  REGRESSÃO ${t.file} › ${t.name}\n            ${head(t.error)}${at}`)
  if (t.log)
    Buffer.from(t.log, 'base64')
      .toString()
      .trim()
      .split('\n')
      .slice(-12)
      .forEach((l) => console.log(`            | ${l.slice(0, 240)}`))
}
if (expected.length)
  console.log(
    `  achados abertos confirmados: ${[...new Set(expected.flatMap((t) => idsOf(t.name)))].join(', ')}`
  )
for (const t of fixed)
  console.log(`  PASSOU com achado aberto (tire da lista se corrigido): ${t.file} › ${t.name}`)
if (tests.length === 0) console.log(`  nenhum teste rodou:\n${result.log.slice(-2000)}`)

process.exit(regressions.length || tests.length === 0 ? 1 : 0)
