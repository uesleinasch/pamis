#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
export const PROTOTYPE = 'docs/design/prototipo/index.html'
const RENDERER = /^src\/renderer\/.*\.(tsx?|css|html)$/
const SCREEN = /^src\/renderer\/src\/(pages|components)\/.*\.tsx$/
const IGNORE = /design-review-ignore:\s*\S+/

const HEX = '#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})'
const PRESETS =
  'success|processing|error|warning|magenta|red|volcano|orange|gold|yellow|lime|green|cyan|blue|geekblue|purple|pink'

const RULES = [
  {
    id: 'hex-solto',
    pattern: new RegExp(`(["'\`])${HEX}\\1|:\\s*${HEX}\\s*[;}]|\\[${HEX}\\]`, 'gi'),
    skip: /^src\/renderer\/src\/theme\//,
    fix: 'use theme.useToken(), variável CSS do antd ou theme/semantic.ts'
  },
  {
    id: 'cor-preset-antd',
    pattern: new RegExp(`\\bcolor=(?:\\{\\s*)?["'](?:${PRESETS})["']`, 'g'),
    fix: 'tag de estado é neutra, com o ponto do Badge; cor de domínio vem de theme/semantic.ts'
  },
  {
    id: 'antd-estatico',
    pattern:
      /\bModal\.(?:confirm|info|success|error|warning)\(|(?<=import\s*\{[^}]*)\b(?:message|notification)\b(?=[^}]*\}\s*from\s*['"]antd['"])/g,
    fix: 'use App.useApp()'
  },
  {
    id: 'classe-interna-antd',
    pattern: /\.ant-[a-z]/g,
    fix: 'customize por token, classNames ou styles'
  },
  {
    id: 'asset-remoto',
    pattern:
      /url\(\s*["']?(?:https?:)?\/\/|@import\s+["'](?:https?:)?\/\/|\bsrc=(?:\{\s*)?["'`]https?:|<link\b[^>]*\bhref=["']https?:/g,
    fix: 'o app é offline: traga o arquivo para o repositório ou use @fontsource'
  }
]

export function addedLines(diff) {
  const files = new Map()
  let lines = null
  let next = 0
  let inHunk = false
  for (const row of diff.split('\n')) {
    if (row.startsWith('diff --git ')) {
      lines = null
      inHunk = false
    } else if (!inHunk && row.startsWith('+++ b/')) {
      lines = new Set()
      files.set(row.slice(6).replace(/\t$/, ''), lines)
    } else if (row.startsWith('@@')) {
      inHunk = true
      next = Number(/\+(\d+)/.exec(row)[1])
    } else if (inHunk && row.startsWith('+')) lines?.add(next++)
  }
  return files
}

export function reviewSource(file, text, added) {
  if (!RENDERER.test(file) || /\.test\./.test(file)) return []
  const rows = text.split('\n')
  const found = []
  for (const rule of RULES) {
    if (rule.skip?.test(file)) continue
    for (const match of text.matchAll(rule.pattern)) {
      const line = text.slice(0, match.index).split('\n').length
      if (!added.has(line)) continue
      const ignored = IGNORE.test(rows[line - 1]) || IGNORE.test(rows[line - 2] ?? '')
      found.push({ level: ignored ? 'exceção' : 'erro', file, line, rule: rule.id, fix: rule.fix })
    }
  }
  return found
}

const componentNames = (html) =>
  new Set(
    [
      ...html.matchAll(
        /^ {0,2}(?:function\s+([A-Z]\w*)\s*\(|const\s+([A-Z]\w*)\s*=\s*(?:\([^\n]*?\)|\w+)\s*=>)/gm
      )
    ].map((m) => m[1] ?? m[2])
  )

export function reviewPrototype(before, after) {
  const found = []
  const add = (level, line, rule, fix) => found.push({ level, file: PROTOTYPE, line, rule, fix })
  for (const m of after.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) {
    if (/\btype=["'](?!text\/javascript|module)/.test(m[1])) continue
    const start = after.slice(0, m.index).split('\n').length
    try {
      new Script(m[2], { filename: 'prototipo', lineOffset: start - 1 })
    } catch (error) {
      const line = Number(/^prototipo:(\d+)/.exec(error.stack)?.[1] ?? start)
      add('erro', line, 'sintaxe', error.message)
    }
  }
  const kept = componentNames(after)
  for (const name of componentNames(before)) {
    if (kept.has(name)) continue
    const ignored = new RegExp(`design-review-ignore:\\s*${name}\\b\\s*\\S+`).test(after)
    add(
      ignored ? 'exceção' : 'erro',
      1,
      'funcao-removida',
      `${name} existia na base: função aprovada não sai do mockup`
    )
  }
  return found
}

export function docsWarning(files) {
  const screen = files.find((file) => SCREEN.test(file))
  if (!screen || files.some((file) => file.startsWith('docs/ui/'))) return []
  return [
    {
      level: 'aviso',
      file: screen,
      line: 1,
      rule: 'docs-ui',
      fix: 'tela ou componente mudou e docs/ui/ não: confira o doc da tela'
    }
  ]
}

const git = (...args) =>
  execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe']
  })

function main() {
  const ref =
    process.argv.find((arg) => arg.startsWith('--base='))?.slice('--base='.length) ||
    'origin/production'
  const base = git('merge-base', ref, 'HEAD').trim()
  const read = (file) =>
    existsSync(resolve(ROOT, file)) ? readFileSync(resolve(ROOT, file), 'utf8') : ''

  const added = addedLines(
    git('diff', '--no-ext-diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '-U0', base)
  )
  for (const file of git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean))
    added.set(
      file,
      new Set(
        read(file)
          .split('\n')
          .map((_, i) => i + 1)
      )
    )
  const changed = [
    ...new Set([...added.keys(), ...git('diff', '--name-only', base).split('\n').filter(Boolean)])
  ]

  const found = [...added].flatMap(([file, lines]) => reviewSource(file, read(file), lines))
  if (changed.includes(PROTOTYPE)) {
    const existed = git('ls-tree', '--name-only', base, '--', PROTOTYPE).trim()
    const before = existed ? git('show', `${base}:${PROTOTYPE}`) : ''
    found.push(...reviewPrototype(before, read(PROTOTYPE)))
  }
  found.push(...docsWarning(changed))

  for (const { level, file, line, rule, fix } of found)
    console.log(`${level}  ${file}:${line}  ${rule}: ${fix}`)
  const errors = found.filter((item) => item.level === 'erro').length
  console.log(
    `design:review contra ${ref} (${base.slice(0, 7)}): ${changed.length} arquivo(s), ${errors} erro(s), ${found.length - errors} aviso(s) ou exceção(ões).`
  )
  if (errors) process.exitCode = 1
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(`design:review não rodou: ${String(error.stderr || error.message).trim()}`)
    process.exitCode = 2
  }
}
