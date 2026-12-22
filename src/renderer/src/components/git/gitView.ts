import type {
  GitFailureReason,
  GitFile,
  GitOpResult,
  GitStatus,
  GitStatusResult
} from '@shared/gitTypes'
import { relativeTime } from '@renderer/components/shell/integrationStatus'

export type GitSyncOp = 'fetch' | 'pull' | 'push' | 'publish'
export type GitOpFailure = Extract<GitOpResult, { ok: false }>
export type GitOpSuccess = Extract<GitOpResult, { ok: true }>

export const CONFLICT_STAGE = 'Stage (marca o conflito como resolvido)'
export const STAGE_FAILED = 'Não deu para mudar Staged Changes.'

export function commitsText(n: number): string {
  return `${n} ${n === 1 ? 'commit' : 'commits'}`
}

export function splitPath(path: string): [dir: string, name: string] {
  const i = path.lastIndexOf('/')
  return i < 0 ? ['', path] : [path.slice(0, i), path.slice(i + 1)]
}

export function fileKey(file: Pick<GitFile, 'path' | 'staged'>): string {
  return `${file.staged ? 'staged' : 'changes'}:${file.path}`
}

export function nextSelection(files: GitFile[], current: string | null): string | null {
  if (current === null || files.some((f) => fileKey(f) === current)) return current
  const path = current.slice(current.indexOf(':') + 1)
  const moved = files.find((f) => f.path === path)
  return moved ? fileKey(moved) : null
}

export function changedCount(status: GitStatusResult | undefined): number {
  return status?.ok ? new Set(status.files.map((f) => f.path)).size : 0
}

export function syncBlock(status: GitStatus): string | null {
  if (!status.branch) return 'Sem branch (HEAD solto): use o terminal.'
  if (status.remotes.length === 0) return 'Este repositório não tem remoto.'
  return null
}

export function fetchTip(status: GitStatus, now: number): string {
  if (status.remotes.length === 0) return 'Reler a pasta'
  if (status.lastFetch === null) return 'Nenhum fetch ainda'
  const when = relativeTime(status.lastFetch, now)
  return `Último fetch ${when === 'agora' ? 'agora mesmo' : when}`
}

export interface GitNotice {
  type: 'success' | 'info'
  text: string
}

export function opNotice(op: GitSyncOp, result: GitOpSuccess): GitNotice {
  const status = result.status.ok ? result.status : null
  const n = result.count ?? 0
  switch (op) {
    case 'fetch':
      if (result.skipped && status && !status.upstream) {
        return {
          type: 'info',
          text:
            status.remotes.length === 0
              ? 'Pasta relida. Este repositório não tem remoto.'
              : 'Pasta relida. Há mais de um remoto e nenhum se chama origin: faça o fetch pelo terminal.'
        }
      }
      return {
        type: 'success',
        text:
          status?.upstream && status.behind > 0
            ? `Fetch feito: ${commitsText(status.behind)} para receber.`
            : 'Fetch feito: nada de novo no remoto.'
      }
    case 'pull':
      return n > 0
        ? { type: 'success', text: `Pull feito: ${commitsText(n)} recebido${n === 1 ? '' : 's'}.` }
        : { type: 'success', text: 'Nada para receber: a branch já está em dia.' }
    case 'push':
      return n > 0
        ? { type: 'success', text: `Push feito: ${commitsText(n)} enviado${n === 1 ? '' : 's'}.` }
        : { type: 'info', text: 'Nada para enviar.' }
    case 'publish':
      return { type: 'success', text: 'Branch publicada.' }
  }
}

export interface GitAlertView {
  title: string
  text: string
  terminal: boolean
  files?: string[]
  output?: string
}

const BUSY = 'Outro processo do git está usando este repositório. Espere terminar e tente de novo.'

export function opAlert(op: GitSyncOp, result: GitOpFailure): GitAlertView {
  const status = result.status?.ok ? result.status : null
  const output = result.output
  switch (result.kind) {
    case 'offline':
      return {
        title: `O ${op} falhou.`,
        text: 'Não deu para falar com o remoto. Confira a conexão e tente de novo.',
        terminal: false,
        output
      }
    case 'auth':
      return {
        title: `O ${op} precisa de login.`,
        text:
          op === 'push' || op === 'publish'
            ? 'Faça o primeiro push pelo terminal.'
            : 'Faça o primeiro acesso pelo terminal.',
        terminal: true,
        output
      }
    case 'diverged':
      return {
        title: op === 'push' ? 'O push foi recusado.' : 'O pull não foi feito.',
        text: `Esta branch e o remoto seguiram caminhos diferentes: ${commitsText(status?.behind ?? 0)} para receber e ${status?.ahead ?? 0} para enviar. Junte os dois pelo terminal e tente de novo.`,
        terminal: true,
        output
      }
    case 'rejected':
      return {
        title: 'O push foi recusado.',
        text: 'O remoto não aceitou o push. Veja os Detalhes e resolva pelo terminal.',
        terminal: true,
        output
      }
    case 'local-changes':
      return {
        title: 'O pull não foi feito.',
        text: 'Estes arquivos têm alterações aqui e também mudaram no remoto. Faça o commit delas ou resolva pelo terminal e tente de novo.',
        terminal: true,
        files: result.files,
        output
      }
    case 'locked':
      return { title: `O ${op} não foi feito.`, text: BUSY, terminal: false, output }
    case 'no-remote':
      return status && status.remotes.length > 1
        ? {
            title: `O ${op} não foi feito.`,
            text: 'Há mais de um remoto e nenhum se chama origin. Publique a branch pelo terminal.',
            terminal: true,
            output
          }
        : {
            title: `O ${op} não foi feito.`,
            text: 'Este repositório não tem remoto.',
            terminal: false
          }
    default:
      return {
        title: `O ${op} falhou.`,
        text: 'O git devolveu um erro. Veja os Detalhes.',
        terminal: true,
        output
      }
  }
}

export type CommitOutcome =
  | { kind: 'done'; hash: string }
  | { kind: 'message'; text: string }
  | { kind: 'alert'; view: GitAlertView }

export function commitOutcome(result: GitOpResult): CommitOutcome {
  if (result.ok) return { kind: 'done', hash: result.hash ?? '' }
  if (result.kind === 'locked') return { kind: 'message', text: `O commit não foi feito. ${BUSY}` }
  if (result.kind === 'nothing')
    return { kind: 'message', text: 'Nada em Staged Changes para o commit.' }
  if (result.kind === 'hook-failed') {
    return {
      kind: 'alert',
      view: {
        title: 'O commit foi recusado.',
        text: 'A verificação do repositório falhou. Corrija o que ela aponta e faça o commit de novo; a mensagem e as alterações continuam aqui.',
        terminal: true,
        output: result.output
      }
    }
  }
  return {
    kind: 'alert',
    view: {
      title: 'O commit falhou.',
      text: 'O git devolveu um erro. Veja os Detalhes; a mensagem e as alterações continuam aqui.',
      terminal: true,
      output: result.output
    }
  }
}

export function commitBlock(stagedCount: number, message: string): string | null {
  if (stagedCount === 0) return 'Nada em Staged Changes para o commit.'
  return message.trim() ? null : 'Escreva a mensagem do commit.'
}

export type GitEmptyAction = 'choose' | 'terminal' | 'retry' | null

export interface GitEmptyView {
  text: string
  showDir: boolean
  action: GitEmptyAction
}

export function emptyView(reason: GitFailureReason): GitEmptyView {
  switch (reason) {
    case 'no-dir':
      return { text: 'Esta tarefa não tem pasta de trabalho.', showDir: false, action: 'choose' }
    case 'dir-missing':
      return { text: 'A pasta de trabalho não existe mais.', showDir: true, action: 'choose' }
    case 'not-repo':
      return { text: 'Esta pasta não é um repositório git.', showDir: true, action: 'terminal' }
    case 'git-missing':
      return { text: 'O git não foi encontrado neste computador.', showDir: false, action: null }
    default:
      return { text: 'Não deu para ler o git desta pasta.', showDir: false, action: 'retry' }
  }
}
