import { useCallback } from 'react'
import { App } from 'antd'
import type { Team } from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { usesTeam } from '@renderer/components/workflow/sharedWorkflow'
import { teamDeleteBlockers } from './teamMeta'

export function useTeamDelete(): (team: Pick<Team, 'id' | 'name'>, onDone?: () => void) => void {
  const { message, modal } = App.useApp()

  return useCallback(
    (team, onDone) => {
      const refuse = (content: string): void => {
        modal.warning({
          title: `Não dá para excluir o time ${team.name}`,
          content,
          okText: 'Entendi'
        })
      }
      void Promise.all([
        window.api.listWorkflows(),
        window.api.listTeams(),
        window.api.listProjectDeliveries({ team_id: team.id, open: true })
      ])
        .then(([workflows, teams, deliveries]) => {
          const blockers = teamDeleteBlockers(
            teams.find((t) => t.id === team.id)?.task_count ?? 0,
            workflows.filter((w) => w.team_id === team.id).length,
            deliveries.length,
            workflows
              .filter((w) => w.team_id !== team.id && usesTeam(w, team.id))
              .map((w) => w.name)
          )
          if (blockers) {
            refuse(blockers)
            return
          }
          modal.confirm({
            title: `Excluir o time ${team.name}?`,
            content: 'O organograma sai junto. Agentes e skills continuam no catálogo.',
            okText: 'Excluir',
            okButtonProps: { danger: true },
            cancelText: 'Cancelar',
            onOk: async () => {
              try {
                await window.api.deleteTeam(team.id)
                message.success('Time excluído')
                onDone?.()
              } catch (error) {
                refuse(errorMessage(error))
              }
            }
          })
        })
        .catch((error) => message.error(`Não consegui conferir o time: ${errorMessage(error)}`))
    },
    [message, modal]
  )
}
