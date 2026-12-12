import type { PublishFeedInput } from '@shared/types'

export interface BootFailure {
  step: string
  error: string
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function runGuarded(steps: ReadonlyArray<readonly [string, () => void]>): BootFailure[] {
  const failures: BootFailure[] = []
  for (const [step, run] of steps) {
    try {
      run()
    } catch (error) {
      console.error(`[boot] ${step} falhou:`, error)
      failures.push({ step, error: errorText(error) })
    }
  }
  return failures
}

export function bootNotices(
  failures: readonly BootFailure[],
  migrationProblems: readonly string[]
): PublishFeedInput[] {
  const notices: PublishFeedInput[] = []
  if (failures.length > 0) {
    notices.push({
      origin: 'sistema',
      tone: 'erro',
      title: 'Parte da Pamis não iniciou',
      body: `${failures.map((f) => `${f.step}: ${f.error}`).join('\n')}\n\nO resto do app funciona. Reabra a Pamis para tentar de novo.`
    })
  }
  if (migrationProblems.length > 0) {
    notices.push({
      origin: 'sistema',
      tone: 'erro',
      title: 'O banco não foi atualizado por inteiro',
      body: `${migrationProblems.join('\n')}\n\nAlgumas telas podem falhar. Faça um backup em Configurações → Backup antes de continuar.`
    })
  }
  return notices
}

export interface DatabaseFailureText {
  message: string
  detail: string
}

function failureHint(error: unknown): string {
  const code = String((error as { code?: unknown } | null)?.code ?? '')
  if (/NOTADB|CORRUPT/.test(code)) {
    return 'O arquivo está corrompido ou não é um banco da Pamis. Restaure um backup.'
  }
  if (/FULL|ENOSPC/.test(code)) return 'O disco está cheio. Libere espaço e abra a Pamis de novo.'
  if (/BUSY|LOCKED/.test(code)) {
    return 'O arquivo está travado por outro programa. Feche-o e abra a Pamis de novo.'
  }
  if (/CANTOPEN|READONLY|PERM|EACCES/.test(code)) {
    return 'A Pamis não tem permissão para ler ou gravar a pasta de dados.'
  }
  return 'Restaure um backup ou confira a pasta de dados.'
}

export function databaseFailureText(error: unknown, dbPath: string): DatabaseFailureText {
  return {
    message: 'A Pamis não conseguiu abrir o banco de dados.',
    detail: `${failureHint(error)}\n\nArquivo: ${dbPath}\nMotivo: ${errorText(error)}`
  }
}
