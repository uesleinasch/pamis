import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import type { Page } from '@playwright/test'

const OUT = join(resolve(__dirname, '..'), 'out')
const WINDOW_SCRIPTS = [join(OUT, 'renderer'), join(OUT, 'preload')]
const target = (): string | undefined => process.env.PAMIS_COVERAGE
const raw = (dir: string): string => join(dir, 'raw')

export async function startCoverage(page: Page): Promise<boolean> {
  if (!target()) return false
  await page.coverage.startJSCoverage({ resetOnNavigation: false })
  return true
}

/** Guarda a cobertura V8 crua da janela no formato do NODE_V8_COVERAGE; a conversão fica para o fim da suíte. */
export async function saveCoverage(page: Page): Promise<void> {
  const dir = target()
  if (!dir) return
  const result = (await page.coverage.stopJSCoverage()).flatMap((e) => {
    const file = e.url.startsWith('file://') ? fileURLToPath(e.url) : e.url
    return WINDOW_SCRIPTS.some((scripts) => file.startsWith(scripts))
      ? [{ url: pathToFileURL(file).href, functions: e.functions }]
      : []
  })
  mkdirSync(raw(dir), { recursive: true })
  writeFileSync(
    join(raw(dir), `${randomBytes(6).toString('hex')}.json`),
    JSON.stringify({ result })
  )
}

/** Pasta do NODE_V8_COVERAGE do processo main, convertida junto com a da janela. */
export function mainCoverageDir(): string | undefined {
  const dir = target()
  return dir && raw(dir)
}

export function resetCoverage(): void {
  const dir = target()
  if (dir) rmSync(dir, { recursive: true, force: true })
}

export async function writeCoverage(): Promise<void> {
  const dir = target()
  if (!dir || !existsSync(raw(dir))) return
  const { convertV8Coverage } = await import('../scripts/v8-coverage.mjs')
  const map = await convertV8Coverage(dir, 'out/renderer')
  map.merge(await convertV8Coverage(dir, 'out/preload'))
  map.merge(await convertV8Coverage(dir, 'out/main'))
  writeFileSync(join(dir, 'coverage-final.json'), JSON.stringify(map.toJSON()))
  rmSync(raw(dir), { recursive: true, force: true })
}
