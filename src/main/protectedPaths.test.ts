import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  assertWorkingDir,
  protectedDirError,
  protectedDirReason,
  type PathSystem
} from './protectedPaths'

const linux = (links: Record<string, string> = {}): PathSystem => ({
  path: path.posix,
  home: '/home/u',
  realpath: (p) => links[p] ?? p
})

const windows = (links: Record<string, string> = {}): PathSystem => ({
  path: path.win32,
  home: 'C:\\Users\\u',
  realpath: (p) => links[p] ?? p
})

describe('protectedDirReason no Linux', () => {
  it.each([
    '/',
    '/etc',
    '/etc/nginx',
    '/usr/local/bin',
    '/bin',
    '/sbin',
    '/lib',
    '/lib64',
    '/boot',
    '/var/log',
    '/sys',
    '/proc',
    '/dev',
    '/opt/app',
    '/root',
    '/run',
    '/snap/x',
    '/home/u',
    '/home/u/',
    '~',
    '~/',
    '/home/u/.ssh',
    '~/.ssh/x',
    '~/.gnupg',
    '~/.config/x'
  ])('recusa %s', (dir) => {
    expect(protectedDirReason(dir, linux())).toMatch(/^Pasta protegida: /)
  })

  it.each([
    '/home/u/Code/x',
    '~/Code/x',
    '/tmp',
    '/srv/app',
    '/home/u/.local/x',
    '/home/outro',
    '  '
  ])('aceita %s', (dir) => {
    expect(protectedDirReason(dir, linux())).toBeNull()
  })

  it('resolve .. e barra final', () => {
    expect(protectedDirReason('/home/u/Code/../.ssh/', linux())).toContain('/home/u/.ssh')
    expect(protectedDirReason('/home/u/Code/..', linux())).toContain('pasta pessoal inteira')
    expect(protectedDirReason('/tmp/../etc', linux())).toContain('pasta do sistema')
  })

  it('segue link para pasta protegida, inclusive em subpasta que não existe', () => {
    const sys = linux({ '/tmp/x': '/etc' })
    expect(protectedDirReason('/tmp/x', sys)).toContain('aponta para /etc')
    const missing = {
      ...sys,
      realpath: (p: string) => (p === '/tmp/x/novo' ? null : sys.realpath(p))
    }
    expect(protectedDirReason('/tmp/x/novo', missing)).toContain('aponta para /etc/novo')
  })

  it('home atrás de link (Silverblue) aceita subpasta', () => {
    const sys = linux({ '/home/u': '/var/home/u', '/home/u/Code/x': '/var/home/u/Code/x' })
    expect(protectedDirReason('/home/u/Code/x', sys)).toBeNull()
    expect(protectedDirReason('/home/u', sys)).toContain('pasta pessoal inteira')
  })
})

describe('protectedDirReason no Windows', () => {
  it.each([
    'C:\\',
    'D:\\',
    'C:\\Windows',
    'c:\\windows\\System32',
    'C:\\Program Files',
    'C:\\Program Files (x86)\\App',
    'C:\\ProgramData\\x',
    'C:\\Users\\u',
    'c:\\users\\U\\',
    '~',
    'C:\\Users\\u\\AppData\\Roaming',
    '~\\.ssh'
  ])('recusa %s', (dir) => {
    expect(protectedDirReason(dir, windows())).toMatch(/^Pasta protegida: /)
  })

  it.each(['C:\\Users\\u\\Code\\x', '~\\Code', 'D:\\projetos\\app', 'C:\\Users\\outro'])(
    'aceita %s',
    (dir) => {
      expect(protectedDirReason(dir, windows())).toBeNull()
    }
  )

  it('segue junção para pasta protegida', () => {
    const sys = windows({ 'D:\\link': 'C:\\Windows' })
    expect(protectedDirReason('D:\\link', sys)).toContain('aponta para C:\\Windows')
  })
})

describe('protectedDirError com o disco de verdade', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'pamis-protected-'))
  afterAll(() => rmSync(base, { recursive: true, force: true }))

  it('recusa link real para /etc e aceita pasta comum', () => {
    mkdirSync(path.join(base, 'projeto'))
    symlinkSync('/etc', path.join(base, 'etc-link'))
    expect(protectedDirError(path.join(base, 'projeto'))).toBeNull()
    expect(protectedDirError(path.join(base, 'etc-link'))).toContain('aponta para /etc')
  })

  it('assertWorkingDir deixa passar vazio e o valor que já estava gravado', () => {
    expect(() => assertWorkingDir(null)).not.toThrow()
    expect(() => assertWorkingDir('')).not.toThrow()
    expect(() => assertWorkingDir('/etc', '/etc')).not.toThrow()
    expect(() => assertWorkingDir('/etc', null)).toThrow(/Pasta protegida/)
  })
})
