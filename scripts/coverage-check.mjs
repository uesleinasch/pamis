#!/usr/bin/env node
// Uso: node scripts/coverage-check.mjs [src/arquivo ...]
// Confere que unit (coverage/), e2e (coverage/e2e/) e UI (coverage/ui/) contam as mesmas instruções
// por arquivo: para cada arquivo, statements e linhas (as do coverage-report) de cada fonte, quantos
// coincidem em todas e quantos a soma (merge do istanbul, por localização) acrescenta. Sem
// argumentos, escolhe um arquivo do renderer, um do main e um do shared presentes em mais de uma
// fonte. Falha se alguma fonte põe instrução em linha vazia, comentário ou declaração só de tipo.
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'
import libCoverage from 'istanbul-lib-coverage'

const root = resolve(import.meta.dirname, '..')
const sources = Object.fromEntries(
  Object.entries({ unit: 'coverage', e2e: 'coverage/e2e', ui: 'coverage/ui' })
    .map(([name, dir]) => [name, resolve(root, dir, 'coverage-final.json')])
    .filter(([, file]) => existsSync(file))
    .map(([name, file]) => [name, JSON.parse(readFileSync(file, 'utf8'))])
)
if (Object.keys(sources).length < 2) {
  console.error('Precisa de pelo menos duas fontes de cobertura (unit, e2e, ui).')
  process.exit(1)
}

const key = ({ start, end }) => `${start.line}:${start.column}-${end.line}:${end.column}`
const keysOf = (fc) => new Set(Object.values(fc.statementMap).map(key))
const linesOf = (fc) => new Set(Object.values(fc.statementMap).map((loc) => loc.start.line))
const compare = (sets) => {
  const common = [...sets[0]].filter((k) => sets.every((set) => set.has(k))).length
  const union = new Set(sets.flatMap((set) => [...set])).size
  return `${sets.map((set) => set.size).join('/')}, iguais ${common}, soma ${union}`
}
const inSources = (abs) => Object.keys(sources).filter((s) => sources[s][abs])

function pick(prefix) {
  let best = null
  for (const abs of new Set(Object.values(sources).flatMap(Object.keys))) {
    if (!relative(root, abs).startsWith(prefix) || abs.endsWith('.test.ts')) continue
    const found = inSources(abs)
    const executed = found.filter((s) => s !== 'unit')
    if (found.length < 2 || !executed.length) continue
    const hits = Math.min(
      ...executed.map((s) => Object.values(sources[s][abs].s).filter((n) => n > 0).length)
    )
    const score = found.length * 1e6 + hits
    if (!best || score > best.score) best = { abs, score }
  }
  return best?.abs
}

const args = process.argv.slice(2)
const files = args.length
  ? args.map((f) => resolve(root, f))
  : ['src/renderer/', 'src/main/', 'src/shared/'].map(pick).filter(Boolean)

for (const abs of files) {
  const found = inSources(abs)
  const covs = found.map((s) => sources[s][abs])
  // O merge altera o primeiro objeto que recebe; sem a cópia, a fonte seguinte já viria somada.
  const merged = libCoverage.createCoverageMap({})
  for (const fc of covs) merged.merge({ [abs]: structuredClone(fc) })
  const mergedFc = merged.fileCoverageFor(abs)
  console.log(
    `${relative(root, abs)} (${readFileSync(abs, 'utf8').split('\n').length} linhas; ${found.join('/')})\n` +
      `  statements ${compare(covs.map(keysOf))}; merge ${Object.keys(mergedFc.statementMap).length}\n` +
      `  linhas     ${compare(covs.map(linesOf))}; merge ${Object.keys(mergedFc.getLineCoverage()).length}`
  )
}

const notCode =
  /^(?:$|\/\/|\/\*|\*|(?:import|export) type\b|(?:export )?(?:declare )?(?:type|interface) \w)/
let bad = 0
for (const [name, data] of Object.entries(sources)) {
  let total = 0
  let own = 0
  const samples = []
  for (const [abs, fc] of Object.entries(data)) {
    if (!existsSync(abs)) continue
    const text = readFileSync(abs, 'utf8').split('\n')
    for (const loc of Object.values(fc.statementMap)) {
      total++
      if (!notCode.test((text[loc.start.line - 1] ?? '').trim())) continue
      own++
      if (samples.length < 3) samples.push(`${relative(root, abs)}:${loc.start.line}`)
    }
  }
  bad += own
  console.log(
    `${name}: ${total} statements em ${Object.keys(data).length} arquivos; em linha que não é código: ${own}${own ? ` (${samples.join(', ')})` : ''}`
  )
}
if (bad) {
  console.error(`${bad} statement(s) em linha vazia, comentário ou tipo`)
  process.exit(1)
}
