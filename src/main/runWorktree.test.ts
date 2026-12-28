import { execFileSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { runGit } from './git'
import { taskWorktree } from './runWorktree'

let root: string
let repo: string
const git = (dir: string, ...args: string[]): string =>
  execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
const task = { id: 7, folder: '7-pintar' }

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'pamis-wt-')))
  repo = join(root, 'repo')
  mkdirSync(join(repo, 'app'), { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.name', 'T')
  git(repo, 'config', 'user.email', 't@example.com')
  git(repo, 'config', 'core.hooksPath', '/dev/null')
  writeFileSync(join(repo, 'app', 'a.txt'), 'um\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-qm', 'um')
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

it('cria o worktree com a branch da task, na mesma subpasta, sem sujar a pasta principal', async () => {
  const dir = join(repo, '.claude', 'worktrees', '7-pintar')
  const made = await taskWorktree(join(repo, 'app'), task, runGit)
  expect(made).toEqual({ dir, branch: 'feature/7-pintar', cwd: join(dir, 'app') })
  expect(readFileSync(join(dir, 'app', 'a.txt'), 'utf8')).toBe('um\n')
  expect(git(repo, 'status', '--porcelain')).toBe('')
  expect(git(repo, 'branch', '--show-current')).toBe('main')
})

it('volta ao worktree que já existe, com ou sem a pasta gravada, e guarda a mudança dele', async () => {
  const { dir } = (await taskWorktree(repo, task, runGit))!
  writeFileSync(join(dir, 'novo.txt'), 'trabalho')
  expect((await taskWorktree(repo, task, runGit))!.dir).toBe(dir)
  expect((await taskWorktree(repo, { ...task, worktree_dir: dir }, runGit))!.dir).toBe(dir)
  expect(readFileSync(join(dir, 'novo.txt'), 'utf8')).toBe('trabalho')
})

it('recria a pasta apagada na mesma branch', async () => {
  const { dir } = (await taskWorktree(repo, task, runGit))!
  writeFileSync(join(dir, 'b.txt'), 'dois')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'dois')
  rmSync(dir, { recursive: true })
  const again = (await taskWorktree(repo, { ...task, worktree_dir: dir }, runGit))!
  expect(again.branch).toBe('feature/7-pintar')
  expect(existsSync(join(dir, 'b.txt'))).toBe(true)
})

it('parte da branch gravada na task quando ela existe', async () => {
  git(repo, 'branch', 'feature/base')
  git(repo, 'commit', '-qm', 'depois', '--allow-empty')
  const { dir } = (await taskWorktree(repo, { ...task, git_branch: 'feature/base' }, runGit))!
  expect(git(dir, 'rev-parse', 'HEAD')).toBe(git(repo, 'rev-parse', 'feature/base'))
})

it('não isola pasta sem git nem pasta que já é um worktree separado', async () => {
  mkdirSync(join(root, 'solta'))
  expect(await taskWorktree(join(root, 'solta'), task, runGit)).toBeNull()
  git(repo, 'worktree', 'add', '-q', '-b', 'outra', join(root, 'outra'))
  expect(await taskWorktree(join(root, 'outra'), task, runGit)).toBeNull()
})

it('falha com o motivo se a pasta gravada é de outro lugar ou se o git recusa', async () => {
  mkdirSync(join(root, 'solta'))
  await expect(
    taskWorktree(repo, { ...task, worktree_dir: join(root, 'solta') }, runGit)
  ).rejects.toThrow('não é um worktree deste repositório')
  const dir = join(repo, '.claude', 'worktrees', '7-pintar')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'x'), '')
  await expect(taskWorktree(repo, task, runGit)).rejects.toThrow('Não consegui preparar o worktree')
  expect(existsSync(join(dir, 'x'))).toBe(true)
})
