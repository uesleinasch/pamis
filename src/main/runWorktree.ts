import { appendFile, mkdir, realpath } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { RunGit } from './git'
import { slug } from './workflowRunPlan'

const WORKTREES = '.claude/worktrees'
const ADD_TIMEOUT_MS = 120_000

export const worktreeFolder = (task: { id: number; name: string }): string =>
  `${task.id}-${slug(task.name).slice(0, 40)}`.replace(/-$/, '')

export interface WorktreeTask {
  id: number
  folder: string
  worktree_dir?: string | null
  git_branch?: string | null
}

export interface TaskWorktree {
  /** Raiz do worktree. */
  dir: string
  branch: string | null
  /** Pasta da execução dentro dele: a mesma subpasta que `cwd` tinha no repositório. */
  cwd: string
}

function listed(porcelain: string): { path: string; branch: string | null }[] {
  return porcelain
    .split('\n\n')
    .map((block) => block.split('\n'))
    .flatMap((lines) => {
      const value = (key: string): string | null =>
        lines.find((line) => line.startsWith(`${key} `))?.slice(key.length + 1) ?? null
      const path = value('worktree')
      return path ? [{ path, branch: value('branch')?.replace(/^refs\/heads\//, '') ?? null }] : []
    })
}

/**
 * Worktree da task para uma execução: volta ao que já existe ou cria um a partir do HEAD da pasta
 * principal. `null` quando não há o que isolar: pasta sem git, ou que já é um worktree separado.
 * Nunca apaga nada.
 */
export async function taskWorktree(
  cwd: string,
  task: WorktreeTask,
  run: RunGit
): Promise<TaskWorktree | null> {
  const git = async (dir: string, args: string[], timeoutMs?: number): Promise<string> => {
    const result = await run(dir, args, undefined, { timeoutMs })
    if (result.code === 0) return result.stdout.trimEnd()
    const reason = result.timedOut ? 'o git não respondeu a tempo' : result.stderr.trim()
    throw new Error(`Não consegui preparar o worktree da tarefa: ${reason || 'o git falhou'}`)
  }
  const real = (path: string): Promise<string> => realpath(path).catch(() => path)

  const place = await run(cwd, ['rev-parse', '--show-toplevel', '--show-prefix'])
  if (place.missing || (place.code !== 0 && /not a git repository/.test(place.stderr))) return null
  if (place.code !== 0) await git(cwd, ['rev-parse', '--show-toplevel'])
  const [top, prefix = ''] = place.stdout.split('\n')

  const worktrees = listed(await git(cwd, ['worktree', 'list', '--porcelain']))
  const main = worktrees[0]?.path
  if (!main || (await real(top)) !== (await real(main))) return null

  const find = async (
    path: string
  ): Promise<{ path: string; branch: string | null } | undefined> => {
    const target = await real(path)
    for (const item of worktrees.slice(1)) if ((await real(item.path)) === target) return item
    return undefined
  }
  const exists = (path: string): Promise<boolean> =>
    realpath(path).then(
      () => true,
      () => false
    )
  const at = async (dir: string, branch: string | null): Promise<TaskWorktree> => {
    const inner = join(dir, prefix)
    if (!(await exists(inner))) {
      throw new Error(`A pasta ${prefix} não existe no worktree da tarefa: ${dir}`)
    }
    return { dir, branch, cwd: prefix ? inner.replace(/\/+$/, '') : dir }
  }

  if (task.worktree_dir && (await exists(task.worktree_dir))) {
    const own = await find(task.worktree_dir)
    if (!own) {
      throw new Error(
        `A pasta gravada como worktree da tarefa não é um worktree deste repositório: ${task.worktree_dir}`
      )
    }
    return at(own.path, own.branch)
  }

  const dir = join(main, WORKTREES, task.folder)
  const registered = await find(dir)
  if (registered && (await exists(dir))) return at(registered.path, registered.branch)

  const ignored = await run(main, ['check-ignore', '-q', dir])
  if (ignored.code !== 0) {
    const common = await git(main, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    const exclude = join(common, 'info', 'exclude')
    await mkdir(dirname(exclude), { recursive: true })
    await appendFile(exclude, `\n${WORKTREES}/\n`)
  }

  const hasBranch = async (name: string): Promise<boolean> =>
    (await run(main, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])).code === 0
  const branch = `feature/${task.folder}`
  const base = task.git_branch && (await hasBranch(task.git_branch)) ? task.git_branch : 'HEAD'
  if (registered) await git(main, ['worktree', 'prune'])
  await git(
    main,
    (await hasBranch(branch))
      ? ['worktree', 'add', dir, branch]
      : ['worktree', 'add', '-b', branch, dir, base],
    ADD_TIMEOUT_MS
  )
  return at(dir, branch)
}
