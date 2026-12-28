import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runGit } from './git'
import { inSameRepo } from './sameRepo'

let base: string
const at = (...parts: string[]): string => join(base, ...parts)
const git = (dir: string, ...args: string[]): void => {
  execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args])
}
const check = async (dir: string, other: string): Promise<boolean | null> => {
  const [found] = await inSameRepo(dir, [{ dir: other }], runGit)
  return found ? found.same_dir : null
}

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), 'pamis-repo-'))
  for (const dir of ['repo/src', 'outro', 'solta/dentro', 'solta-2']) {
    mkdirSync(at(dir), { recursive: true })
  }
  for (const repo of ['repo', 'outro']) git(at(repo), 'init', '-q')
  git(at('repo'), 'commit', '-q', '--allow-empty', '-m', 'inicio')
  git(at('repo'), 'worktree', 'add', '-q', at('frente'))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

it('mesma pasta e subpasta do repositório são o mesmo diretório', async () => {
  expect(await check(at('repo'), at('repo'))).toBe(true)
  expect(await check(at('repo', 'src'), at('repo'))).toBe(true)
})

it('worktree é o mesmo repositório em outro diretório', async () => {
  expect(await check(at('frente'), at('repo', 'src'))).toBe(false)
})

it('outro repositório não conta', async () => {
  expect(await check(at('repo'), at('outro'))).toBeNull()
})

it('sem git, vale a mesma pasta ou uma dentro da outra', async () => {
  expect(await check(at('solta'), at('solta', 'dentro'))).toBe(true)
  expect(await check(at('solta', 'dentro'), at('solta'))).toBe(true)
  expect(await check(at('solta'), at('solta-2'))).toBeNull()
  expect(await check(at('solta'), at('repo'))).toBeNull()
})

it('pasta que não existe não conta, dos dois lados', async () => {
  expect(await check(at('sumiu'), at('sumiu'))).toBeNull()
  expect(await check(at('repo'), at('sumiu'))).toBeNull()
})
