import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import path, { type PlatformPath } from 'node:path'

export interface PathSystem {
  path: PlatformPath
  home: string
  realpath: (p: string) => string | null
}

const LINUX_SYSTEM = new Set([
  'etc',
  'usr',
  'bin',
  'sbin',
  'boot',
  'var',
  'sys',
  'proc',
  'dev',
  'opt',
  'root',
  'run',
  'snap'
])
const LINUX_HOME_SECRETS = ['.ssh', '.gnupg', '.config']
const WINDOWS_HOME_SECRETS = ['.ssh', 'appdata']

const isWindows = (p: PlatformPath): boolean => p.sep === '\\'

function isSystemFolder(name: string, p: PlatformPath): boolean {
  if (isWindows(p)) {
    const n = name.toLowerCase()
    return n === 'windows' || n === 'programdata' || n.startsWith('program files')
  }
  return LINUX_SYSTEM.has(name) || name.startsWith('lib')
}

function realOrAncestor(abs: string, sys: PathSystem): string | null {
  const { path: p } = sys
  const rest: string[] = []
  let current = abs
  for (;;) {
    const real = sys.realpath(current)
    if (real) return p.join(real, ...rest)
    const parent = p.dirname(current)
    if (parent === current) return null
    rest.unshift(p.basename(current))
    current = parent
  }
}

interface Hit {
  at: string
  label: string
}

function classify(abs: string, homes: string[], p: PlatformPath): Hit | null {
  const win = isWindows(p)
  const key = (s: string): string => (win ? s.toLowerCase() : s)
  for (const home of homes) {
    if (key(abs) === key(home)) return { at: home, label: 'a sua pasta pessoal inteira' }
    const rel = p.relative(home, abs)
    if (rel && rel !== '..' && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel)) {
      const first = rel.split(p.sep)[0]
      const secrets = win ? WINDOWS_HOME_SECRETS : LINUX_HOME_SECRETS
      return secrets.includes(key(first))
        ? { at: p.join(home, first), label: 'uma pasta de chaves e configurações' }
        : null
    }
  }
  const root = p.parse(abs).root
  if (key(abs) === key(root)) return { at: root, label: 'a raiz do disco' }
  const first = abs.slice(root.length).split(p.sep)[0]
  return isSystemFolder(first, p) ? { at: root + first, label: 'uma pasta do sistema' } : null
}

export function protectedDirReason(dir: string, sys: PathSystem): string | null {
  const { path: p } = sys
  const trimmed = dir.trim()
  if (!trimmed) return null
  const expanded =
    trimmed === '~' || trimmed.startsWith('~/') || (isWindows(p) && trimmed.startsWith('~\\'))
      ? sys.home + trimmed.slice(1)
      : trimmed
  const lexical = p.resolve(sys.home, expanded)
  const real = realOrAncestor(lexical, sys)
  const realHome = sys.realpath(sys.home)
  const homes = [p.resolve(sys.home), ...(realHome ? [realHome] : [])]
  const key = (s: string): string => (isWindows(p) ? s.toLowerCase() : s)
  for (const candidate of real && real !== lexical ? [lexical, real] : [lexical]) {
    const hit = classify(candidate, homes, p)
    if (!hit) continue
    const where =
      key(candidate) === key(hit.at) ? `é ${hit.label}` : `fica em ${hit.at}, ${hit.label}`
    const via = candidate === lexical ? '' : ` aponta para ${candidate}, que`
    return `Pasta protegida: ${lexical}${via} ${where}. Escolha a pasta de um projeto, como ~/Code/meu-projeto.`
  }
  return null
}

export function realpathOrNull(p: string): string | null {
  try {
    return realpathSync.native(p)
  } catch {
    return null
  }
}

const nodeSystem = (): PathSystem => ({ path, home: homedir(), realpath: realpathOrNull })

export const protectedDirError = (dir: string): string | null =>
  protectedDirReason(dir, nodeSystem())

export function assertWorkingDir(next: string | null | undefined, current?: string | null): void {
  if (!next || next === current) return
  const reason = protectedDirError(next)
  if (reason) throw new Error(reason)
}
