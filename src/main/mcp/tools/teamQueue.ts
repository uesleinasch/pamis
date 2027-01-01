import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { fail, ok } from '../reply'
import type { ToolContext } from '../toolContext'
import { resolveTeam } from './tasks'
import { failFrom, service } from './workflows'

export function registerTeamQueueTools(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'team_queue',
    {
      title: 'Fila de um time',
      description:
        'A fila de execuções de um time. action=list (team: nome ou id) mostra o que está rodando, pausado, aguardando e na fila. action=cancel tira da fila o que ainda espera a vez no time (só de uma task, com task_id); a execução em curso termina. Exige confirm_token: a primeira chamada devolve o que sai. action=resend manda de novo ao time a task (task_id) que já está com ele; é recusado enquanto o envio anterior tem execução ativa. Para entregar uma task a um time pela primeira vez, use team em update_task.',
      inputSchema: {
        action: z.enum(['list', 'cancel', 'resend']),
        team: z.union([z.string(), z.number()]).optional(),
        task_id: z.number().int().positive().optional(),
        confirm_token: z.string().optional()
      }
    },
    async ({ action, team, task_id, confirm_token }) => {
      try {
        const svc = await service()
        if (action === 'resend') {
          if (task_id === undefined) return fail('validation', 'action=resend exige task_id.')
          return ok(svc.resendToTeam(task_id, 'mcp'))
        }
        if (team === undefined) return fail('validation', `action=${action} exige team.`)
        const found = resolveTeam(team)
        if (!found.ok) return found.response
        const runs = svc
          .teamQueue(found.id)
          .filter((r) => task_id === undefined || r.task_id === task_id)
        if (action === 'list') return ok({ team_id: found.id, runs })

        const waiting = runs.filter((r) => r.status === 'fila')
        if (waiting.length === 0) return ok({ team_id: found.id, cancelled: 0 })
        const operation = {
          kind: 'cancel_team_queue',
          payload: { team: found.id, task_id: task_id ?? null, runs: waiting.map((r) => r.id) }
        }
        if (!confirm_token) {
          return fail(
            'needs_confirmation',
            `Tira ${waiting.length} execução(ões) da fila do time. Confirme com o usuário.`,
            { confirm_token: ctx.confirmStore.issue(operation), preview: { runs: waiting } }
          )
        }
        const consumed = ctx.confirmStore.consume(confirm_token, operation)
        if (!consumed.ok) return fail(consumed.code, consumed.message)
        return ok({ team_id: found.id, cancelled: svc.cancelTeamQueue(found.id, task_id) })
      } catch (error) {
        return failFrom(error)
      }
    }
  )
}
