import { execFileSync, spawn } from 'child_process'
import { constants } from 'os'
import {
  checkExitCode,
  checkReport,
  diffBaseRefusal,
  diffSummary,
  parseNumstat,
  type DiffFile
} from './stepToolset'

// Roda como `ELECTRON_RUN_AS_NODE=1 <electron> <este arquivo> check|diff …`, pelos scripts do plugin do passo.
// Sem apagar a variável, um comando que abre o Electron (e2e) rodaria como Node.
delete process.env.ELECTRON_RUN_AS_NODE

const [tool, ...args] = process.argv.slice(2)

function check(command: string[]): void {
  if (command.length === 0) {
    process.stderr.write('uso: pamis-check <comando> [argumentos…]\n')
    process.exit(2)
  }
  const started = Date.now()
  const chunks: Buffer[] = []
  const child = spawn(command[0], command.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.on('data', (c: Buffer) => chunks.push(c))
  child.stderr.on('data', (c: Buffer) => chunks.push(c))
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => child.kill(sig))
  child.on('error', (err) => {
    process.stdout.write(`$ ${command.join(' ')}\nnão consegui rodar: ${err.message}\n`)
    process.exit(127)
  })
  child.on('close', (code, signal) => {
    const report = checkReport({
      command,
      code,
      signal,
      ms: Date.now() - started,
      output: Buffer.concat(chunks).toString('utf8')
    })
    process.stdout.write(`${report}\n`)
    process.exit(checkExitCode(code, signal ? constants.signals[signal] : null))
  })
}

const git = (...a: string[]): string =>
  execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })

function defaultBase(): string {
  try {
    return git('symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD').trim()
  } catch {
    return 'origin/main'
  }
}

function diff(base = defaultBase()): void {
  const refusal = diffBaseRefusal(base)
  if (refusal) {
    process.stderr.write(`${refusal}\n`)
    process.exit(2)
  }
  try {
    const mergeBase = git('merge-base', base, 'HEAD').trim()
    const files: DiffFile[] = [
      ...parseNumstat(git('diff', '--numstat', '--no-renames', mergeBase)),
      ...git('ls-files', '--others', '--exclude-standard')
        .split('\n')
        .filter(Boolean)
        .map((path) => ({ path, added: null, removed: null, untracked: true }))
    ]
    process.stdout.write(`${diffSummary(`${base} (${mergeBase.slice(0, 7)})`, files)}\n`)
  } catch (err) {
    process.stderr.write(`pamis-diff: ${(err as Error).message}\n`)
    process.exit(1)
  }
}

if (tool === 'check') check(args)
else if (tool === 'diff') diff(args[0])
else {
  process.stderr.write(`ferramenta desconhecida: ${tool ?? ''}\n`)
  process.exit(2)
}
