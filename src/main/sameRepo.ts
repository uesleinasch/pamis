import { realpath } from 'node:fs/promises'
import { isAbsolute, relative } from 'node:path'
import type { RunGit } from './git'

interface Place {
  repo: string | null
  root: string
}

async function placeOf(dir: string, run: RunGit): Promise<Place | null> {
  let real: string
  try {
    real = await realpath(dir)
  } catch {
    return null
  }
  const result = await run(real, [
    'rev-parse',
    '--path-format=absolute',
    '--git-common-dir',
    '--show-toplevel'
  ])
  const [repo, root] = result.code === 0 ? result.stdout.split('\n') : []
  return repo && root ? { repo, root } : { repo: null, root: real }
}

function inside(base: string, dir: string): boolean {
  const path = relative(base, dir)
  return path === '' || (path !== '..' && !path.startsWith('../') && !isAbsolute(path))
}

/**
 * Quem trabalha no mesmo repositório de `dir`, worktrees inclusive (`same_dir` separa os dois casos).
 * Sem git, vale a mesma pasta ou uma dentro da outra. Pasta que não existe não conta.
 */
export async function inSameRepo<T extends { dir: string }>(
  dir: string,
  others: T[],
  run: RunGit
): Promise<(T & { same_dir: boolean })[]> {
  const here = others.length > 0 ? await placeOf(dir, run) : null
  if (!here) return []
  const cache = new Map<string, Promise<Place | null>>()
  const found = await Promise.all(
    others.map(async (other) => {
      if (!cache.has(other.dir)) cache.set(other.dir, placeOf(other.dir, run))
      const there = await cache.get(other.dir)
      if (!there) return null
      const same =
        here.repo || there.repo
          ? here.repo === there.repo
          : inside(here.root, there.root) || inside(there.root, here.root)
      return same ? { ...other, same_dir: !here.repo || here.root === there.root } : null
    })
  )
  return found.filter((other) => other !== null)
}
