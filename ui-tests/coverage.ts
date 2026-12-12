import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Page } from '@playwright/test'
import libCoverage from 'istanbul-lib-coverage'
import v8ToIstanbul from 'v8-to-istanbul'

const ROOT = resolve(__dirname, '..')
const RENDERER = join(ROOT, 'out', 'renderer')
const SRC = join(ROOT, 'src') + '/'
const target = (): string | undefined => process.env.PAMIS_COVERAGE
const parts = (dir: string): string => join(dir, 'parts')

export async function startCoverage(page: Page): Promise<boolean> {
  if (!target()) return false
  await page.coverage.startJSCoverage({ resetOnNavigation: false })
  return true
}

/** Guarda a cobertura V8 crua da janela; a conversão para istanbul fica para o fim da suíte. */
export async function saveCoverage(page: Page): Promise<void> {
  const dir = target()
  if (!dir) return
  const entries = (await page.coverage.stopJSCoverage())
    .filter((e) => e.url.startsWith('file://') && fileURLToPath(e.url).startsWith(RENDERER))
    .map((e) => ({ url: e.url, functions: e.functions }))
  mkdirSync(parts(dir), { recursive: true })
  writeFileSync(join(parts(dir), `${randomBytes(6).toString('hex')}.json`), JSON.stringify(entries))
}

export function resetCoverage(): void {
  const dir = target()
  if (dir) rmSync(dir, { recursive: true, force: true })
}

export async function writeCoverage(): Promise<void> {
  const dir = target()
  if (!dir || !existsSync(parts(dir))) return
  const map = libCoverage.createCoverageMap({})
  for (const name of readdirSync(parts(dir))) {
    const entries = JSON.parse(readFileSync(join(parts(dir), name), 'utf8')) as {
      url: string
      functions: Parameters<ReturnType<typeof v8ToIstanbul>['applyCoverage']>[0]
    }[]
    for (const entry of entries) {
      const converter = v8ToIstanbul(
        fileURLToPath(entry.url),
        0,
        undefined,
        // applyCoverage passa o caminho relativo do sourcemap; o toIstanbul, o absoluto.
        (p) => p.includes('node_modules') || !p.includes('src/')
      )
      await converter.load()
      converter.applyCoverage(entry.functions)
      map.merge(converter.toIstanbul())
    }
  }
  map.filter((file) => file.startsWith(SRC))
  writeFileSync(join(dir, 'coverage-final.json'), JSON.stringify(map.toJSON()))
  rmSync(parts(dir), { recursive: true, force: true })
}
