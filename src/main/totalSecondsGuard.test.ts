import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname)

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.ts$/.test(name) && !/\.test\.ts$/.test(name) ? [path] : []
  })
}

describe('total_seconds tem um escritor só', () => {
  it('nenhum arquivo do main além de timeEntryQueries.ts atribui tasks.total_seconds', () => {
    const writers = sources(root)
      .filter((file) => /total_seconds\s*=(?!=)/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(root, file))
    expect(writers).toEqual(['timeEntryQueries.ts'])
  })
})
