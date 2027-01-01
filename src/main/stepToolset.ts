import { posix } from 'path'

export const CHECK_MAX_LINES = 40
export const CHECK_TAIL_LINES = 15
export const OK_TAIL_LINES = 5
export const DIFF_MAX_FILES = 80
const MAX_LINE_CHARS = 300

// eslint-disable-next-line no-control-regex
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g
const RELEVANT = [
  /\berror TS\d+:/,
  /^Found \d+ errors?\b/,
  /^\s*FAIL\s/,
  /^\s*[×✕✗✖]\s/,
  /^\s*\d+:\d+\s+error\s/,
  /^npm (ERR!|error) (?!A complete log)\S/,
  /^\s*[A-Z]\w*Error\b.*:/,
  /^\s*❯ (?!.*node_modules).+:\d+:\d+\s*$/,
  /^\s*(Test Files|Tests)\s.*\bfailed\b/,
  /\b(error|errors|failed|failure)\b\s*[:!]/i,
  /^\s*error\b/i
]
const ESLINT_FILE = /^(\/|[A-Za-z]:\\)\S/
const ESLINT_PROBLEM = /^\s*\d+:\d+\s+error\s/

export interface CheckResult {
  command: string[]
  code: number | null
  signal: string | null
  ms: number
  output: string
}

const clip = (line: string): string =>
  line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line

export function relevantLines(output: string): string[] {
  const picked: string[] = []
  const seen = new Set<string>()
  const add = (line: string): void => {
    if (seen.has(line)) return
    seen.add(line)
    picked.push(line)
  }
  let eslintFile: string | null = null
  for (const line of output.replace(ANSI, '').split(/\r?\n/)) {
    const text = line.trimEnd()
    if (ESLINT_FILE.test(text)) eslintFile = text
    if (!RELEVANT.some((re) => re.test(text))) continue
    if (eslintFile && ESLINT_PROBLEM.test(text)) add(eslintFile)
    add(text)
  }
  return picked
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`

export const shellQuote = (word: string): string =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`

/** Código de saída do `pamis-check`: o do comando; morto por sinal vira 128 + o número, como no shell. */
export function checkExitCode(code: number | null, signalNumber: number | null): number {
  if (code != null) return code
  return signalNumber ? 128 + signalNumber : 1
}

export function checkReport(r: CheckResult): string {
  const lines = r.output
    .replace(ANSI, '')
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter(Boolean)
  const status =
    r.code === 0
      ? 'ok · código 0'
      : r.signal
        ? `falhou · morto por ${r.signal}`
        : `falhou · código ${r.code}`
  const out = [`$ ${r.command.map(shellQuote).join(' ')}`, `${status} · ${seconds(r.ms)}`]
  if (r.code === 0) {
    out.push(...lines.slice(-OK_TAIL_LINES).map(clip))
    return out.join('\n')
  }
  const relevant = relevantLines(r.output)
  if (relevant.length === 0) {
    const tail = lines.slice(-CHECK_TAIL_LINES)
    out.push(
      `sem padrão de erro conhecido; fim da saída (${tail.length} de ${lines.length} linhas):`
    )
    out.push(...tail.map(clip))
    return out.join('\n')
  }
  out.push(...relevant.slice(0, CHECK_MAX_LINES).map(clip))
  if (relevant.length > CHECK_MAX_LINES)
    out.push(
      `… mais ${relevant.length - CHECK_MAX_LINES} linhas de erro (${lines.length} linhas na saída)`
    )
  return out.join('\n')
}

export interface DiffFile {
  path: string
  added: number | null
  removed: number | null
  untracked?: boolean
}

/** Linhas do `git diff --numstat`; arquivo binário vem com `-` e fica sem contagem. */
export function parseNumstat(text: string): DiffFile[] {
  const files: DiffFile[] = []
  for (const line of text.split('\n')) {
    const m = /^(-|\d+)\t(-|\d+)\t(.+)$/.exec(line)
    if (!m) continue
    files.push({
      path: m[3],
      added: m[1] === '-' ? null : Number(m[1]),
      removed: m[2] === '-' ? null : Number(m[2])
    })
  }
  return files
}

const counts = (f: DiffFile): string =>
  f.untracked ? 'novo, não rastreado' : f.added == null ? 'binário' : `+${f.added} −${f.removed}`

const sum = (files: DiffFile[], key: 'added' | 'removed'): number =>
  files.reduce((n, f) => n + (f[key] ?? 0), 0)

const plural = (n: number): string => `${n} ${n === 1 ? 'arquivo' : 'arquivos'}`

export function diffSummary(base: string, files: DiffFile[]): string {
  if (files.length === 0) return `base ${base} · nenhuma mudança`
  const out = [
    `base ${base} · ${plural(files.length)} · +${sum(files, 'added')} −${sum(files, 'removed')}`
  ]
  const byDir = new Map<string, DiffFile[]>()
  for (const f of files) {
    const dir = posix.dirname(f.path)
    byDir.set(dir, [...(byDir.get(dir) ?? []), f])
  }
  let shown = 0
  for (const dir of [...byDir.keys()].sort()) {
    const group = byDir.get(dir) ?? []
    out.push(
      `${dir === '.' ? './' : `${dir}/`} · ${plural(group.length)} · +${sum(group, 'added')} −${sum(group, 'removed')}`
    )
    for (const f of group) {
      if (shown++ >= DIFF_MAX_FILES) continue
      out.push(`  ${posix.basename(f.path)} ${counts(f)}`)
    }
  }
  if (shown > DIFF_MAX_FILES) out.push(`… mais ${shown - DIFF_MAX_FILES} arquivos fora da lista`)
  return out.join('\n')
}

export const diffBaseRefusal = (base: string): string | null =>
  base.startsWith('-') ? `base inválida: ${base}` : null

export const TOOLSET_SKILL = 'pamis-ferramentas'

const TOOLSET_SKILL_BODY = `---
name: ${TOOLSET_SKILL}
description: "Checagens com saída curta (pamis-check) e resumo do diff da branch (pamis-diff). Use ao rodar typecheck, testes, lint ou build e antes de revisar ou entregar mudanças."
---

- \`pamis-check <comando> [argumentos…]\`: roda o comando e devolve o código de saída, a duração e só as linhas de erro (ou o fim da saída, se não reconhecer o formato). O código de saída é o do comando. Ex.: \`pamis-check npm run typecheck\`, \`pamis-check npx vitest run src/a.test.ts\`.
- Passe um comando só, sem \`&&\`, pipe ou redirecionamento; para vários, chame uma vez cada.
- \`pamis-diff [base]\`: arquivos mudados contra a base (padrão: a branch padrão do remoto), com +/- por pasta, sem o conteúdo. Para ver um arquivo, use \`git diff <base> -- <arquivo>\`.
- Precisa da saída inteira de um comando? Rode-o sem \`pamis-check\`.
`

/** Scripts e skill do toolset no plugin do passo; `bin/` entra no PATH do passo. */
export function toolsetPluginFiles(
  execPath: string,
  cliPath: string
): { path: string; content: string; mode?: number }[] {
  const script = (tool: string): string =>
    `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${shellQuote(execPath)} ${shellQuote(cliPath)} ${tool} "$@"\n`
  return [
    { path: posix.join('bin', 'pamis-check'), content: script('check'), mode: 0o755 },
    { path: posix.join('bin', 'pamis-diff'), content: script('diff'), mode: 0o755 },
    { path: posix.join('skills', TOOLSET_SKILL, 'SKILL.md'), content: TOOLSET_SKILL_BODY }
  ]
}
