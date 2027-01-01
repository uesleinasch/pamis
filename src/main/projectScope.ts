import { existsSync } from 'node:fs'
import path from 'node:path/posix'
import type { FeedItem } from '@shared/types'
import {
  basename,
  dangerousCommand,
  dangerousWords,
  gitArgs,
  shortFlags,
  SHELLS,
  splitCommands,
  unwrap,
  type Vars
} from '@shared/dangerousCommand'
import { protectedDirError, realpathOrNull } from './protectedPaths'

export interface ScopeSystem {
  realpath: (p: string) => string | null
  exists: (p: string) => boolean
  isProtected: (p: string) => boolean
}

const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])
const HIDDEN_EXPANSION = /\$\(|`|<<|[<>]\(/
const SCOPE_VARIABLE = /^(GIT_\w+|CDPATH|HOME|IFS)=/
const OUT_OF_SCOPE_WORDS = new Set(['sudo', 'doas', 'env', 'xargs'])
const REDIRECT = /^\d*(>>?\|?|<)/
const GLOB = /[*?[]/

function resolveReal(base: string, target: string, sys: ScopeSystem): string {
  let current = target.startsWith('/') ? '/' : base
  for (const part of target.split('/')) {
    if (!part || part === '.') continue
    if (part === '..') current = path.dirname(current)
    else {
      const next = path.join(current, part)
      current = sys.realpath(next) ?? next
    }
  }
  return current
}

const isWithin = (root: string, abs: string): boolean =>
  abs === root || abs.startsWith(root === '/' ? '/' : `${root}/`)

function targetInside(target: string, base: string, root: string, sys: ScopeSystem): boolean {
  if (!target || target.startsWith('~') || /[$`{]/.test(target)) return false
  const parts = target.replace(/\/+$/, '').split('/')
  const glob = parts.findIndex((part) => GLOB.test(part))
  if (glob < 0) {
    const real = resolveReal(base, target, sys)
    return real !== root && isWithin(root, real)
  }
  if (glob < parts.length - 1) return false
  const parent = parts.slice(0, glob).join('/')
  return isWithin(root, resolveReal(base, target.startsWith('/') ? `/${parent}` : parent, sys))
}

function dirInside(target: string, base: string, root: string, sys: ScopeSystem): string | null {
  if (!target || /^[~-]|[$`{*?[]/.test(target)) return null
  const real = resolveReal(base, target, sys)
  return isWithin(root, real) ? real : null
}

function withoutRedirects(args: string[]): string[] {
  const kept: string[] = []
  for (let i = 0; i < args.length; i++) {
    const operator = REDIRECT.exec(args[i])?.[0]
    if (!operator) kept.push(args[i])
    else if (operator === args[i]) i++
  }
  return kept
}

function rmTargets(args: string[]): string[] {
  const end = args.indexOf('--')
  return end < 0
    ? args.filter((a) => !a.startsWith('-'))
    : [...args.slice(0, end).filter((a) => !a.startsWith('-')), ...args.slice(end + 1)]
}

function hasRepoInside(from: string, root: string, sys: ScopeSystem): boolean {
  for (let dir = from; isWithin(root, dir); dir = path.dirname(dir)) {
    if (sys.exists(path.join(dir, '.git'))) return true
    if (dir === root) return false
  }
  return false
}

function commandStaysInside(command: string, root: string, sys: ScopeSystem): boolean {
  if (HIDDEN_EXPANSION.test(command)) return false
  // Um cd em subshell não vale depois dela: o alvo precisa ficar dentro a partir de toda pasta já vista.
  const bases = [root]
  const all = (target: string): boolean =>
    bases.every((base) => targetInside(target, base, root, sys))

  const rmInside = (args: string[]): boolean => {
    const targets = rmTargets(args)
    return targets.length > 0 && targets.every(all)
  }

  const findInside = (args: string[]): boolean => {
    const first = args.findIndex((a) => /^[-(!]/.test(a))
    const paths = first < 0 ? args : args.slice(0, first)
    if (/^-[HLOD]/.test(args[0] ?? '')) return false
    if (args.includes('-follow') || args.includes('-files0-from')) return false
    const starts = paths.length ? paths : ['.']
    if (!starts.every((p) => bases.every((base) => dirInside(p, base, root, sys)))) return false
    for (let i = 0; i < args.length; i++) {
      if (!/^-(exec|ok)(dir)?$/.test(args[i])) continue
      const end = args.findIndex((a, j) => j > i && (a === ';' || a === '+'))
      const [name, ...inner] = args.slice(i + 1, end < 0 ? undefined : end)
      if (basename(name ?? '') !== 'rm') return false
      if (!rmTargets(inner).every((t) => t === '{}' || all(t))) return false
    }
    return true
  }

  const gitInside = (words: string[]): boolean => {
    const options = words.slice(1, words.length - gitArgs(words).length)
    let dirs = [...bases]
    for (let i = 0; i < options.length; i++) {
      if (options[i] !== '-C') return false
      const target = options[++i] ?? ''
      const next = dirs.map((dir) => dirInside(target, dir, root, sys))
      if (next.includes(null)) return false
      dirs = next as string[]
    }
    return gitArgs(words)[0] !== 'push' && dirs.every((dir) => hasRepoInside(dir, root, sys))
  }

  const walk = (text: string, depth: number): boolean => {
    if (depth > 4) return false
    const vars: Vars = new Map()
    for (const { words: raw, piped } of splitCommands(text)) {
      if (raw.some((w) => SCOPE_VARIABLE.test(w) || OUT_OF_SCOPE_WORDS.has(basename(w)))) {
        return false
      }
      const label = dangerousWords(raw, depth, vars, piped)
      const [name, ...rest] = unwrap(raw, vars)
      const args = withoutRedirects(rest)
      if (name === 'popd') return false
      if (name === 'cd' || name === 'pushd') {
        if (args.length !== 1) return false
        const next = bases.map((base) => dirInside(args[0], base, root, sys))
        if (next.includes(null)) return false
        for (const dir of next as string[]) if (!bases.includes(dir)) bases.push(dir)
      } else if (name === 'eval') {
        if (!walk(args.join(' '), depth + 1)) return false
      } else if (!label) continue
      else if (name === 'rm') {
        if (!rmInside(args)) return false
      } else if (name === 'find') {
        if (!findInside(args)) return false
      } else if (name === 'git') {
        if (!gitInside([name, ...args])) return false
      } else if (SHELLS.has(name)) {
        const flag = args.findIndex((a) => shortFlags(a).includes('c'))
        if (flag < 0 || !walk(args[flag + 1] ?? '', depth + 1)) return false
      } else return false
    }
    return true
  }
  return walk(command, 0)
}

const nodeSystem: ScopeSystem = {
  realpath: realpathOrNull,
  exists: existsSync,
  isProtected: (p) => protectedDirError(p) !== null
}

/**
 * O pedido fica dentro da pasta da execução? Na dúvida (variável, substituição, texto cortado),
 * comando destrutivo conta como fora. Comando comum do Bash não é analisado.
 */
export function staysInProject(
  item: Pick<FeedItem, 'permission_tool' | 'permission_input' | 'permission_rule'>,
  workingDir: string | null | undefined,
  sys: ScopeSystem = nodeSystem
): boolean {
  const input = item.permission_input ?? ''
  const tool = item.permission_tool ?? ''
  const root = workingDir ? resolveReal('/', workingDir, sys) : null
  if (FILE_TOOLS.has(tool)) return !root || isWithin(root, resolveReal(root, input, sys))
  if (tool !== 'Bash') return true
  if (item.permission_rule && !dangerousCommand(input)) return true
  if (!root || root === '/' || sys.isProtected(root) || input.endsWith('…')) return false
  return commandStaysInside(input, root, sys)
}
