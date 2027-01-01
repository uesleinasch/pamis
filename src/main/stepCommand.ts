import { spawn } from 'node:child_process'

export const COMMAND_OUTPUT_MAX_CHARS = 20_000
const KILL_GRACE_MS = 5000

export interface CommandRun {
  command: string
  cwd: string
  env: NodeJS.ProcessEnv
  signal: AbortSignal
  onSpawn?: (pid: number) => void
}

export interface CommandResult {
  /** null quando o processo não chegou a sair sozinho (sinal, tempo limite, falha ao lançar). */
  exitCode: number | null
  output: string
  error: string | null
}

const keepTail = (text: string): string =>
  text.length > COMMAND_OUTPUT_MAX_CHARS ? text.slice(-COMMAND_OUTPUT_MAX_CHARS) : text

function killGroup(pid: number, signal: NodeJS.Signals): void {
  try {
    process.kill(-pid, signal)
  } catch {
    // O grupo já acabou.
  }
}

/** Roda o comando num grupo de processos próprio; saída e erro juntos, só o fim. */
export function runCommand(run: CommandRun): Promise<CommandResult> {
  return new Promise((resolve) => {
    let output = ''
    let spawnError: Error | null = null
    let settled = false
    const child = spawn('/bin/sh', ['-c', run.command], {
      cwd: run.cwd,
      env: run.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true
    })
    const pid = child.pid
    if (pid) run.onSpawn?.(pid)
    const kill = (): void => {
      if (!pid) return
      killGroup(pid, 'SIGTERM')
      setTimeout(() => killGroup(pid, 'SIGKILL'), KILL_GRACE_MS).unref()
    }
    if (run.signal.aborted) kill()
    else run.signal.addEventListener('abort', kill, { once: true })
    const append = (chunk: string): void => {
      output = keepTail(output + chunk)
    }
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', append)
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', append)

    const finish = (code: number | null): void => {
      if (settled) return
      settled = true
      run.signal.removeEventListener('abort', kill)
      // O que o comando deixou em segundo plano não sobrevive ao passo.
      if (pid) kill()
      if (spawnError) {
        resolve({
          exitCode: null,
          output,
          error: `Não consegui rodar o comando: ${spawnError.message}`
        })
        return
      }
      resolve({
        exitCode: code,
        output,
        error:
          code === 0
            ? null
            : code === null
              ? 'O comando foi interrompido.'
              : `O comando saiu com o código ${code}.`
      })
    }
    child.on('error', (err) => {
      spawnError = err
      if (!pid) finish(null)
    })
    child.on('close', (code) => finish(run.signal.aborted ? null : code))
  })
}
