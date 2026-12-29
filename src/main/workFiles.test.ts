import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  blobHash,
  fileMark,
  filesToSave,
  fileVersion,
  nestedWorktree,
  pathInside,
  workFolder
} from './workFiles'

let base = ''
let root = ''

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'pamis-files-')))
  root = join(base, 'projeto')
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'ação.ts'), 'const ação = "é"\n')
  writeFileSync(join(root, 'vazio'), '')
  writeFileSync(join(root, 'limite'), Buffer.alloc(1024 * 1024))
  writeFileSync(join(root, 'grande'), Buffer.alloc(1024 * 1024 + 1))
  writeFileSync(join(base, 'fora.txt'), 'segredo')
  symlinkSync(join(base, 'fora.txt'), join(root, 'atalho'))
  symlinkSync(base, join(root, 'pasta-de-fora'))
  symlinkSync(root, join(base, 'link'))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

describe('nestedWorktree', () => {
  const git = (cwd: string, ...args: string[]): void => {
    const config = [
      'user.name=t',
      'user.email=t@t',
      'commit.gpgsign=false',
      'protocol.file.allow=always'
    ]
    const options = config.flatMap((item) => ['-c', item])
    execFileSync('git', [...options, ...args], { cwd, stdio: 'ignore' })
  }
  const init = (dir: string): string => {
    mkdirSync(join(dir, 'app/src'), { recursive: true })
    writeFileSync(join(dir, 'app/src/a.ts'), 'a')
    git(dir, 'init')
    git(dir, 'add', '.')
    git(dir, 'commit', '-m', 'a')
    return dir
  }

  it('só o worktree do mesmo repositório; submódulo e outro repositório, não', () => {
    const repo = init(join(base, 'repo'))
    const lib = init(join(base, 'lib'))
    const tree = join(repo, '.claude/worktrees/x')
    git(repo, 'worktree', 'add', tree)
    git(repo, 'submodule', 'add', lib, 'vendor/lib')
    git(lib, 'worktree', 'add', join(repo, 'vendor/tree'))
    init(join(repo, 'vendor/clone'))

    expect(nestedWorktree(repo, join(tree, 'app/src/a.ts'))).toBe(tree)
    expect(nestedWorktree(repo, `${tree}/.`)).toBe(tree)
    expect(nestedWorktree(tree, join(tree, 'app/src/a.ts'))).toBeNull()
    for (const path of [
      'app/src',
      'vendor/lib/app/src',
      'vendor/tree/app/src',
      'vendor/clone/app/src'
    ]) {
      expect(nestedWorktree(repo, join(repo, path, 'a.ts')), path).toBeNull()
    }
    expect(nestedWorktree(repo, join(lib, 'app/src/a.ts'))).toBeNull()

    const inApp = join(repo, 'app/wt')
    git(repo, 'worktree', 'add', inApp)
    expect(nestedWorktree(join(repo, 'app'), join(inApp, 'app/src/a.ts'))).toBe(join(inApp, 'app'))
  })

  it('sem git, ou com o arquivo .git ilegível, nada', () => {
    mkdirSync(join(root, 'solto/src'), { recursive: true })
    expect(nestedWorktree(root, join(root, 'solto/src/a.ts'))).toBeNull()
    writeFileSync(join(root, 'solto/.git'), 'lixo')
    expect(nestedWorktree(root, join(root, 'solto/src/a.ts'))).toBeNull()
  })
})

describe('pathInside', () => {
  it.each([
    ['src/a.ts', 'src/a.ts'],
    ['./src//b/../a.ts', 'src/a.ts'],
    ['/casa/repo/src/a.ts', 'src/a.ts'],
    [' /casa/repo/..config ', '..config'],
    ['~/repo/x.ts', 'x.ts']
  ])('%s vira %s', (given, expected) => {
    expect(pathInside(given, '/casa/repo', '/casa')).toBe(expected)
  })

  it.each(['../a.ts', 'src/../../a.ts', '/casa/repo-outro/a.ts', '/etc/passwd', '..', '~/a.ts'])(
    'recusa %s, que sai da pasta',
    (given) => {
      expect(() => pathInside(given, '/casa/repo', '/casa')).toThrow('fora da pasta de trabalho')
    }
  )

  it('recusa a própria pasta e caractere de controle', () => {
    for (const given of ['.', '/repo', '/repo/']) {
      expect(() => pathInside(given, '/repo')).toThrow('é a própria pasta')
    }
    expect(() => pathInside('a\n## Falta', '/repo')).toThrow('caractere de controle')
  })

  it('sem pasta de trabalho aceita só relativo', () => {
    expect(pathInside('src/./a.ts', null)).toBe('src/a.ts')
    expect(() => pathInside('/repo/a.ts', null)).toThrow('não tem pasta de trabalho')
    expect(() => pathInside('../a.ts', null)).toThrow('fora da pasta de trabalho')
  })
})

describe('versão do arquivo', () => {
  it('é o hash do git hash-object', () => {
    for (const path of ['src/ação.ts', 'vazio', 'limite']) {
      const git = execFileSync('git', ['hash-object', '--no-filters', join(root, path)])
      expect(fileVersion(root, path)).toBe(git.toString().trim())
    }
    expect(blobHash(Buffer.from(''))).toBe('e69de29bb2d1d6434b8b29ae775ad8c2e48c5391')
  })

  it.each(['não-existe', 'grande', 'src', 'atalho', 'pasta-de-fora/fora.txt'])(
    '%s fica sem versão',
    (path) => expect(fileVersion(root, path)).toBeUndefined()
  )
})

describe('filesToSave', () => {
  it('normaliza, descarta vazio e repetido e calcula a versão', () => {
    const version = fileVersion(root, 'src/ação.ts')
    expect(
      filesToSave({ working_dir: root }, [
        { path: join(root, 'src/ação.ts'), why: '  falta\n o teste ' },
        { path: '  ' },
        { path: './src/ação.ts' },
        { path: 'novo.ts', why: ' ' }
      ])
    ).toEqual([{ path: 'src/ação.ts', why: 'falta o teste', version }, { path: 'novo.ts' }])
  })

  it('pasta aberta por link aceita o caminho real e o do link', () => {
    const task = { working_dir: join(base, 'link') }
    for (const dir of [root, join(base, 'link')]) {
      expect(filesToSave(task, [{ path: join(dir, 'vazio') }])).toMatchObject([{ path: 'vazio' }])
    }
  })

  it('um caminho ruim recusa a lista toda', () => {
    expect(() =>
      filesToSave({ working_dir: root }, [{ path: 'vazio' }, { path: '../fora.txt' }])
    ).toThrow('fora da pasta de trabalho')
  })
})

describe('workFolder', () => {
  it('prefere o worktree; sem ele no disco, a pasta efetiva', () => {
    const project_working_dir = base
    expect(workFolder({ worktree_dir: root, project_working_dir })).toBe(root)
    expect(workFolder({ worktree_dir: join(base, 'sumiu'), project_working_dir })).toBe(base)
    expect(workFolder({ working_dir: '~/não-existe/' })).toBe(join(homedir(), 'não-existe'))
    expect(workFolder({})).toBeNull()
  })
})

describe('fileMark', () => {
  it('marca o que sumiu e o que mudou, e nada sem pasta conhecida', () => {
    const version = fileVersion(root, 'vazio')
    expect(fileMark(root, { path: 'vazio', version })).toBeUndefined()
    expect(fileMark(root, { path: 'vazio' })).toBeUndefined()
    expect(fileMark(root, { path: 'vazio', version: 'outra' })).toBe('changed')
    expect(fileMark(root, { path: 'sumiu.ts', version })).toBe('gone')
    expect(fileMark(null, { path: 'sumiu.ts', version })).toBeUndefined()
    expect(fileMark(join(base, 'sem-pasta'), { path: 'sumiu.ts', version })).toBeUndefined()
  })
})
