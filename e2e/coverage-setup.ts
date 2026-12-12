import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Só com PAMIS_COVERAGE (node scripts/run-tests.mjs e2e --coverage): o harness grava a cobertura V8
// do processo main em <dir>/raw e o teardown a converte para istanbul.
export function setup(): void {
  const dir = process.env.PAMIS_COVERAGE
  if (!dir) return
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'raw'), { recursive: true })
}

export async function teardown(): Promise<void> {
  const dir = process.env.PAMIS_COVERAGE
  if (!dir) return
  const { convertE2eCoverage } = await import('../scripts/e2e-coverage.mjs')
  const map = await convertE2eCoverage(dir)
  writeFileSync(join(dir, 'coverage-final.json'), JSON.stringify(map.toJSON()))
}
