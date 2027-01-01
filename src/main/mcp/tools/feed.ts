import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  FEED_ANSWER_LIMIT,
  FEED_ORIGINS,
  FEED_STATES,
  feedAnswerError,
  isFeedDeletable
} from '@shared/feed'
import { asToolRule, suggestedCommands } from '@shared/commandRules'
import type { FeedItem, FeedOrigin, FeedState, PublishFeedInput } from '@shared/types'
import { feedDb, workflowDb } from '../../database'
import { missingFeedLink } from '../../feedQueries'
import { runRoute } from '../../teamIntake'
import { getRun, runTreeIds } from '../../workflowQueries'
import { TOOL_RULE } from '../../workflowSchemas'
import { needsConfirmation } from '../confirmGuard'
import { fail, ok } from '../reply'
import { OUTSIDE_RUN_TREE } from '../stepPolicy'
import type { ToolContext } from '../toolContext'
import { childCallOptions, errorText } from './teams'

// Import dinâmico: o serviço importa electron (janelas e notificação do sistema).
export const feedService = (): Promise<typeof import('../../feedService')> =>
  import('../../feedService')

const POLL_MS = 1000
const PROGRESS_EVERY_MS = 30_000
const WAIT_DEFAULT_SECONDS = 300
const WAIT_MAX_SECONDS = 3600

/** Relê o item até a pergunta sair de aguardando, o cliente desistir ou o tempo acabar. */
export async function waitForAnswer(
  read: () => FeedItem | null,
  timeoutMs: number,
  opts: { signal: AbortSignal; onProgress: (message: string) => void }
): Promise<FeedItem | null> {
  const deadline = Date.now() + timeoutMs
  let nextProgress = Date.now() + PROGRESS_EVERY_MS
  for (;;) {
    const item = read()
    const now = Date.now()
    if (!item || item.ask_state !== 'aguardando' || opts.signal.aborted || now >= deadline) {
      return item
    }
    if (now >= nextProgress) {
      opts.onProgress('Aguardando a resposta no Feed')
      nextProgress = now + PROGRESS_EVERY_MS
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min(POLL_MS, deadline - now)))
  }
}

export function registerFeedTools(server: McpServer, ctx: ToolContext): void {
  const caller = ctx.caller

  server.registerTool(
    'feed',
    {
      title: 'Feed',
      description: `O Feed da Pamis (feed_items): o que a Pamis conta ou pergunta ao usuário, no sino e na tela /feed. Use para avisar o fim de um trabalho longo ou pedir uma decisão; não use para progresso. Ações:
- publish: kind informativo (padrão), confirmar (Confirmar/Negar; resposta sim ou nao) ou texto (resposta livre); title, body, tone (aviso/erro), sub_origin (nome do cliente, ex. "Claude Code"; só vale quando a Pamis não sabe o cliente pela conexão, que tem precedência) e vínculos opcionais task_id, project_id, workflow_id, run_id. Mostra a notificação do sistema se a origem estiver ligada. Devolve o item.
- list: filtros origin, state (${FEED_STATES.join(', ')}), unread, search, from/to (data ou data e hora), limit (até 200), offset; devolve items e counts.
- counts: total, não lidos (unread) e perguntas aguardando (pending).
- get: um item (id), com answer quando respondido. Pedido de Bash aguardando traz suggested_rules, uma regra por parte do comando.
- mark: ids ou all=true, read (padrão true). all acima de ${ctx.bulkThreshold} itens exige confirm_token.
- wait: espera a resposta da pergunta id por até timeout_seconds (padrão ${WAIT_DEFAULT_SECONDS}, máximo ${WAIT_MAX_SECONDS}); devolve a resposta ou still_waiting=true.
- answer: responde a pergunta id com answer (só quando o usuário pedir; confirmar: sim/nao, permissão: permitir/negar/sempre). Com sempre, rules troca a regra exata do pedido pelas suas, que valem no workflow já na execução em curso: * casa qualquer trecho (ex.: ["git log *", "npm run *"]); comando composto precisa de uma regra por parte; sem rules, só o comando exato fica liberado. Um passo de workflow não responde.
- delete: apaga de vez os itens ids (só quando o usuário pedir). Pergunta aguardando ligada a uma execução não apaga: responda ou cancele a execução antes. Sempre exige confirm_token: a primeira chamada devolve quantos apagam e quantos ficam bloqueados. Um passo de workflow não apaga.`,
      inputSchema: {
        action: z.enum(['publish', 'list', 'counts', 'get', 'mark', 'wait', 'answer', 'delete']),
        id: z.number().int().positive().optional(),
        kind: z.enum(['informativo', 'confirmar', 'texto']).optional(),
        title: z.string().trim().min(1).max(200).optional(),
        body: z.string().trim().max(4000).optional(),
        tone: z.enum(['aviso', 'erro']).optional(),
        sub_origin: z.string().trim().min(1).max(80).optional(),
        task_id: z.number().int().positive().optional(),
        project_id: z.number().int().positive().optional(),
        workflow_id: z.number().int().positive().optional(),
        run_id: z.number().int().positive().optional(),
        origin: z.enum(FEED_ORIGINS as readonly [FeedOrigin, ...FeedOrigin[]]).optional(),
        state: z.enum(FEED_STATES as readonly [FeedState, ...FeedState[]]).optional(),
        unread: z.boolean().optional(),
        search: z.string().max(200).optional(),
        from: z.string().max(40).optional(),
        to: z.string().max(40).optional(),
        limit: z.number().int().positive().max(200).optional(),
        offset: z.number().int().nonnegative().optional(),
        ids: z.array(z.number().int().positive()).min(1).max(1000).optional(),
        all: z.boolean().optional(),
        read: z.boolean().optional(),
        timeout_seconds: z.number().int().positive().max(WAIT_MAX_SECONDS).optional(),
        answer: z.string().max(FEED_ANSWER_LIMIT).optional(),
        rules: z.array(z.string().trim().min(1).max(2000)).min(1).max(50).optional(),
        confirm_token: z.string().optional()
      }
    },
    async (args, extra) => {
      try {
        const feed = await feedService()
        const tree = caller.kind === 'step' ? runTreeIds(workflowDb(), caller.runId) : null

        if (args.action === 'publish') {
          if (!args.title) return fail('validation', 'publish exige title.')
          const { task_id, project_id, workflow_id, run_id } = args
          const missing = missingFeedLink(feedDb(), { task_id, project_id, workflow_id, run_id })
          if (missing) return fail('not_found', missing)
          const step = caller.kind === 'step' ? caller : null
          const runId = step ? step.runId : args.run_id
          const input: PublishFeedInput = {
            origin: step ? 'workflow' : 'mcp',
            kind: args.kind ?? 'informativo',
            title: args.title,
            body: args.body,
            tone: args.tone,
            sub_origin: ctx.client ?? args.sub_origin,
            task_id: args.task_id,
            run_id: runId,
            step_id: step?.stepId,
            team_id: step?.teamId,
            member_id: step?.memberId,
            workflow_id:
              (runId === undefined ? undefined : getRun(workflowDb(), runId)?.workflow_id) ??
              args.workflow_id,
            route:
              args.task_id !== undefined
                ? undefined
                : args.project_id !== undefined
                  ? `/project/${args.project_id}`
                  : runId !== undefined
                    ? runRoute(runId)
                    : undefined
          }
          return ok({ item: feed.publishFeed(input) })
        }

        if (args.action === 'list') {
          const { origin, state, unread, run_id, search, from, to, limit, offset } = args
          const filters = { origin, state, unread, run_id, search, from, to, limit, offset }
          return ok({
            items: feed.listFeed(tree ? { ...filters, run_ids: tree } : filters),
            counts: feed.countFeed()
          })
        }

        if (args.action === 'counts') return ok(feed.countFeed())

        if (args.action === 'mark') {
          const read = args.read ?? true
          if (args.all) {
            const counts = feed.countFeed()
            const touched = read ? counts.unread : counts.total - counts.unread
            const operation = { kind: 'mark_feed', payload: { all: true, read } }
            if (needsConfirmation('mark_feed', touched, ctx.bulkThreshold)) {
              if (!args.confirm_token) {
                return fail(
                  'needs_confirmation',
                  `Isto marca ${touched} itens do Feed como ${read ? 'lidos' : 'não lidos'}. Mostre o preview ao usuário e repita a chamada com o confirm_token.`,
                  { confirm_token: ctx.confirmStore.issue(operation), preview: { touched, read } }
                )
              }
              const consumed = ctx.confirmStore.consume(args.confirm_token, operation)
              if (!consumed.ok) return fail(consumed.code, consumed.message)
            }
            return ok({ changed: feed.markFeed('all', read) })
          }
          if (!args.ids) return fail('validation', 'mark exige ids ou all=true.')
          return ok({ changed: feed.markFeed(args.ids, read) })
        }

        if (args.action === 'delete') {
          if (!args.ids) return fail('validation', 'delete exige ids.')
          const ids = [...new Set(args.ids)].sort((a, b) => a - b)
          const operation = { kind: 'delete_feed', payload: { ids } }
          if (needsConfirmation('delete_feed', ids.length, ctx.bulkThreshold)) {
            if (!args.confirm_token) {
              const found = ids.map((id) => feed.getFeedItem(id)).filter((i) => i !== null)
              const blocked = found.filter((i) => !isFeedDeletable(i)).map((i) => i.id)
              const preview = {
                deletes: found.length - blocked.length,
                blocked,
                missing: ids.length - found.length
              }
              return fail(
                'needs_confirmation',
                `Isto apaga ${preview.deletes} itens do Feed de vez; ${blocked.length} perguntas de execução aguardando ficam. Mostre o preview ao usuário e repita a chamada com o confirm_token.`,
                { confirm_token: ctx.confirmStore.issue(operation), preview }
              )
            }
            const consumed = ctx.confirmStore.consume(args.confirm_token, operation)
            if (!consumed.ok) return fail(consumed.code, consumed.message)
          }
          const deleted = feed.deleteFeed(ids)
          return ok({ deleted, kept: ids.length - deleted })
        }

        if (args.id === undefined) return fail('validation', `${args.action} exige id.`)
        const item = feed.getFeedItem(args.id)
        if (!item) return fail('not_found', `Item ${args.id} do Feed não existe.`)
        if (tree && (item.run_id === null || !tree.includes(item.run_id))) {
          return fail('forbidden', OUTSIDE_RUN_TREE)
        }

        if (args.action === 'get') {
          const command = /^Bash\((.+)\)$/s.exec(item.permission_rule ?? '')?.[1]
          const suggested =
            command && item.ask_state === 'aguardando' ? suggestedCommands(command) : []
          return ok({
            item,
            ...(suggested.length ? { suggested_rules: suggested.map(asToolRule) } : {})
          })
        }

        if (args.action === 'wait') {
          if (!item.ask_state) return fail('validation', `O item ${item.id} não é uma pergunta.`)
          const timeout = (args.timeout_seconds ?? WAIT_DEFAULT_SECONDS) * 1000
          const last = await waitForAnswer(
            () => feed.getFeedItem(item.id),
            timeout,
            childCallOptions(extra)
          )
          if (!last) return fail('not_found', `Item ${item.id} do Feed foi apagado.`)
          if (last.ask_state === 'aguardando') {
            return ok({
              still_waiting: true,
              item: last,
              message: 'Ainda aguardando a resposta: chame wait de novo ou siga sem ela.'
            })
          }
          return ok({ still_waiting: false, answer: last.answer, item: last })
        }

        if (args.answer === undefined) return fail('validation', 'answer exige answer.')
        const error = feedAnswerError(item.kind, args.answer)
        if (error) return fail('validation', error)
        if (!args.rules) return ok({ item: feed.answerFeed(item.id, args.answer) })
        if (args.answer !== 'sempre' || !item.permission_rule) {
          return fail(
            'validation',
            'rules só vale com answer=sempre, num pedido de permissão que aceita "Sempre permitir".'
          )
        }
        const rules = z.array(TOOL_RULE).safeParse(args.rules.map(asToolRule))
        if (!rules.success) return fail('validation', rules.error.issues[0].message)
        return ok({ item: feed.answerFeed(item.id, args.answer, rules.data) })
      } catch (error) {
        return fail('app_state', errorText(error))
      }
    }
  )
}
