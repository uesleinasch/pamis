import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { HistoryFile, Task } from '@shared/types'
import { z } from 'zod'
import { getTask, getTaskFindings, saveFinding, saveFindingCheck } from '../../database'
import {
  FINDING_LIMITS,
  judgeFinding,
  rankFindings,
  sameAgent,
  type Finding,
  type RankedFinding
} from '../../findingRules'
import { WORK_FILE_LIMITS, fileMark, filesToSave, workFolder } from '../../workFiles'
import { broadcastRefresh, recordOperation } from '../effects'
import { SESSION_ID } from '../gitLinkSchema'
import { findingSummary } from '../operationSummary'
import { fail, ok, refusalOf } from '../reply'

const LIST_LIMIT = 50

const line = (max: number): z.ZodType<string, string> =>
  z
    .string()
    .transform((value) => value.replace(/\s+/g, ' ').trim())
    .pipe(z.string().min(1).max(max))

export const rootOf = (task: Task): Task =>
  (task.parent_task_id && getTask(task.parent_task_id)) || task

export function currentIn(root: string | null): (files: HistoryFile[]) => boolean {
  const seen = new Map<string, boolean>()
  return (files) =>
    files.every((file) => {
      const key = `${file.version ?? ''}:${file.path}`
      if (!seen.has(key)) seen.set(key, !fileMark(root, file))
      return seen.get(key)
    })
}

/** Os achados que valem para o trabalho em curso; vazio com a task pai finalizada. */
export function openFindings(
  task: Task,
  root = workFolder(task),
  only: (finding: Finding) => boolean = () => true
): RankedFinding[] {
  const parent = rootOf(task)
  if (parent.status === 'finalizada') return []
  return rankFindings(getTaskFindings(parent.id).filter(only), currentIn(root))
}

export function registerFindingTools(server: McpServer): void {
  server.registerTool(
    'task_findings',
    {
      title: 'Achados compartilhados da task pai',
      description:
        'O que os agentes de uma mesma task pai descobriram no código, para um não refazer a descoberta do outro. Um achado é uma frase que aponta para arquivos, não uma cópia deles; mora na task pai, e uma subtarefa grava e lê os da pai. action=add grava (agent, text, files; symbols e snippet opcionais); achado igual não é gravado de novo nem conta como confirmação. action=list traz os achados por confiança (file filtra por arquivo), sem os contestados; action=get, o achado inteiro com as provas (id). action=confirm registra o que você verificou num achado (id, agent, kind): proved, um teste ou comando comprova (proof); checked, você leu o código e bate, e você não é o autor (proof opcional); contradicted, está errado (proof), e o achado sai da lista. status: comprovado, conferido, não conferido ou conferir de novo (um arquivo mudou desde a última confirmação).',
      inputSchema: {
        action: z.enum(['add', 'list', 'get', 'confirm']),
        task_id: z
          .number()
          .int()
          .positive()
          .describe('A task em que você trabalha: a pasta dela diz a versão dos arquivos.'),
        agent: line(FINDING_LIMITS.agent)
          .optional()
          .describe('add/confirm: quem fala, um nome só seu, o mesmo em todas as chamadas.'),
        session_id: SESSION_ID.optional(),
        text: line(FINDING_LIMITS.text).optional().describe('add: o achado numa frase.'),
        files: z
          .array(z.string().max(WORK_FILE_LIMITS.path))
          .max(FINDING_LIMITS.files)
          .optional()
          .describe('add: caminhos relativos à pasta de trabalho, ao menos um.'),
        symbols: z
          .array(line(FINDING_LIMITS.symbol))
          .max(FINDING_LIMITS.symbols)
          .optional()
          .describe('add: funções, tipos ou chaves citados.'),
        snippet: z
          .string()
          .trim()
          .max(FINDING_LIMITS.snippet)
          .optional()
          .describe('add: o trecho curto que ancora o achado.'),
        file: z
          .string()
          .max(WORK_FILE_LIMITS.path)
          .optional()
          .describe('list: só os achados deste arquivo.'),
        id: z.number().int().positive().optional().describe('get/confirm: id do achado.'),
        kind: z.enum(['proved', 'checked', 'contradicted']).optional().describe('confirm.'),
        proof: z
          .string()
          .trim()
          .max(FINDING_LIMITS.proof)
          .optional()
          .describe('confirm: a prova, ex.: o comando e o resultado.')
      }
    },
    async ({
      action,
      task_id,
      agent,
      session_id,
      text,
      files,
      symbols,
      snippet,
      file,
      id,
      kind,
      proof
    }) => {
      const task = getTask(task_id)
      if (!task) return fail('not_found', `Task ${task_id} não existe.`)
      const parent = rootOf(task)
      const folder = workFolder(task)
      const isCurrent = currentIn(folder)
      const find = (findingId: number | undefined): RankedFinding | undefined => {
        const found = getTaskFindings(parent.id).find((item) => item.id === findingId)
        return found && { ...found, ...judgeFinding(found, isCurrent) }
      }

      if (action === 'add') {
        if (!agent || !text) return fail('validation', 'action=add exige agent, text e files.')
        let saved: HistoryFile[] = []
        const refusal = refusalOf(
          () =>
            (saved = filesToSave(
              task,
              files?.map((path) => ({ path }))
            ))
        )
        if (refusal) return fail('validation', refusal)
        if (saved.length === 0) return fail('validation', 'Informe ao menos um arquivo em files.')
        const added = saveFinding({
          task_id: parent.id,
          source_task_id: task.id,
          agent,
          session_id,
          text,
          files: saved,
          symbols,
          snippet
        })
        if (added.created) {
          recordOperation(parent.id, findingSummary(added.id, text, saved))
          broadcastRefresh()
        }
        return ok({
          ...added,
          task_id: parent.id,
          status: find(added.id)!.status,
          ...(!added.created && {
            message:
              'Já existe um achado igual: nada foi gravado, e repetir não confirma. Se você o verificou, use action=confirm.'
          })
        })
      }

      if (action === 'list') {
        let path: string | undefined
        const refusal = refusalOf(
          () => (path = file && filesToSave(task, [{ path: file }])[0]?.path)
        )
        if (refusal) return fail('validation', refusal)
        const found = rankFindings(getTaskFindings(parent.id), isCurrent).filter(
          (item) => !path || item.files.some((saved) => saved.path === path)
        )
        return ok({
          task_id: parent.id,
          total: found.length,
          findings: found.slice(0, LIST_LIMIT).map((item) => ({
            id: item.id,
            status: item.status,
            text: item.text,
            files: item.files.map((saved) => saved.path),
            agent: item.agent,
            created_at: item.created_at
          }))
        })
      }

      const finding = find(id)
      if (!finding) {
        return fail('not_found', `Achado ${id ?? '(sem id)'} não existe na task ${parent.id}.`)
      }
      if (action === 'get') {
        return ok({
          ...finding,
          score: undefined,
          files: finding.files.map((item) => ({ ...item, mark: fileMark(folder, item) }))
        })
      }

      if (!agent || !kind) return fail('validation', 'action=confirm exige id, agent e kind.')
      if (kind !== 'checked' && !proof) {
        return fail('validation', `kind=${kind} exige proof: o teste ou comando e o resultado.`)
      }
      if (kind === 'checked' && sameAgent(agent, finding.agent)) {
        return fail(
          'validation',
          'Quem gravou o achado não o confere: outro agente confere, ou use kind=proved com a prova.'
        )
      }
      const paths = finding.files.map(({ path }) => ({ path }))
      const gone = paths.filter((item) => fileMark(folder, item) === 'gone')
      if (kind !== 'contradicted' && gone.length > 0) {
        return fail(
          'validation',
          `${gone.map((item) => item.path).join(', ')} não existe na pasta desta task (${folder}): não dá para confirmar daqui.`
        )
      }
      saveFindingCheck({
        finding_id: finding.id,
        kind,
        agent,
        session_id,
        proof,
        files: filesToSave(task, paths)
      })
      return ok({ id: finding.id, task_id: parent.id, status: find(finding.id)!.status })
    }
  )
}
