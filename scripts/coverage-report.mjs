#!/usr/bin/env node
// Uso: node scripts/coverage-report.mjs [--files N] [--check]
// Soma coverage/coverage-final.json (unit), coverage/e2e/ e coverage/ui/ (os que existirem) e
// agrupa por área de scripts/coverage-areas.json.
import { existsSync, readFileSync } from 'node:fs'
import { resolve, relative } from 'node:path'
import libCoverage from 'istanbul-lib-coverage'

const root = resolve(import.meta.dirname, '..')
const args = process.argv.slice(2)
const filesArg = args.indexOf('--files')
const topFiles = filesArg >= 0 ? Number(args[filesArg + 1] ?? 5) : 0
const check = args.includes('--check')

const sources = ['coverage', 'coverage/e2e', 'coverage/ui']
  .map((dir) => resolve(root, dir, 'coverage-final.json'))
  .filter((file) => existsSync(file))
if (!sources.length) {
  console.error('Sem cobertura: rode npm run test:coverage (ou as suítes e2e/ui com cobertura).')
  process.exit(1)
}
const map = libCoverage.createCoverageMap({})
for (const file of sources) map.merge(JSON.parse(readFileSync(file, 'utf8')))

const areas = JSON.parse(readFileSync(resolve(root, 'scripts/coverage-areas.json'), 'utf8')).areas

// Pasta termina em '/'; o prefixo mais longo vence, então um arquivo pode sair da área da pasta dele.
function areaOf(file, list) {
  let best = null
  for (const area of list) {
    for (const prefix of area.paths) {
      if (file.startsWith(prefix) && (!best || prefix.length > best.len))
        best = { area, len: prefix.length }
    }
  }
  return best?.area ?? null
}

const totals = new Map(areas.map((a) => [a.name, { covered: 0, total: 0, files: [] }]))
const unmapped = { covered: 0, total: 0 }
let allCovered = 0
let allTotal = 0
for (const abs of map.files()) {
  const file = relative(root, abs)
  if (!file.startsWith('src/') || file.endsWith('.test.ts')) continue
  const { covered, total } = map.fileCoverageFor(abs).toSummary().lines
  allCovered += covered
  allTotal += total
  const area = areaOf(file, areas)
  const t = area ? totals.get(area.name) : unmapped
  t.covered += covered
  t.total += total
  t.files?.push({ file, covered, total })
}

const pct = (c, t) => (t ? (100 * c) / t : 100)
let failed = 0
const lines = [`fontes: ${sources.map((s) => relative(root, s)).join(', ')}`]
for (const area of areas) {
  const t = totals.get(area.name)
  const p = pct(t.covered, t.total)
  const ok = p >= area.target
  if (!ok) failed++
  lines.push(
    `${ok ? 'OK   ' : 'BAIXO'} ${area.tier.padEnd(7)} ${area.name.padEnd(28)} ${p.toFixed(1).padStart(5)}% / ${area.target}%  (${t.covered}/${t.total})`
  )
  if (topFiles && !ok) {
    t.files
      .sort((a, b) => b.total - b.covered - (a.total - a.covered))
      .slice(0, topFiles)
      .forEach((f) =>
        lines.push(
          `        ${f.file} ${pct(f.covered, f.total).toFixed(0)}% (${f.total - f.covered} sem cobertura)`
        )
      )
  }
}
lines.push(
  `TOTAL ${pct(allCovered, allTotal).toFixed(2)}% (${allCovered}/${allTotal}); fora de área: ${unmapped.total} linhas`
)
console.log(lines.join('\n'))
if (check && failed) {
  console.error(`${failed} área(s) abaixo da meta`)
  process.exit(1)
}
