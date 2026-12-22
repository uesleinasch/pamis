import { App } from 'antd'
import type { Agent, AgentSkill, AgentUsage } from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { skillUsers, usagePlaces } from './catalog'

export interface CatalogDelete {
  deleteAgent: (agent: Agent, usage: AgentUsage | undefined, onDone?: () => void) => void
  deleteSkill: (skill: AgentSkill, agents: readonly Agent[], onDone?: () => void) => void
}

export function useCatalogDelete(): CatalogDelete {
  const { message, modal } = App.useApp()

  const refuse = (title: string, intro: string, places: string[]): void => {
    modal.warning({
      title,
      content: (
        <div>
          <p style={{ margin: '0 0 8px' }}>{intro}</p>
          <ul style={{ margin: 0, paddingLeft: 18 }}>
            {places.map((place, i) => (
              <li key={i}>{place}</li>
            ))}
          </ul>
        </div>
      ),
      okText: 'Entendi'
    })
  }

  const confirm = (
    what: string,
    run: () => Promise<void>,
    done: string,
    onDone?: () => void
  ): void => {
    modal.confirm({
      title: `Excluir ${what}?`,
      okText: 'Excluir',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: async () => {
        try {
          await run()
          message.success(done)
          onDone?.()
        } catch (error) {
          modal.warning({
            title: `Não dá para excluir ${what}`,
            content: errorMessage(error),
            okText: 'Entendi'
          })
        }
      }
    })
  }

  return {
    deleteAgent: (agent, usage, onDone) => {
      const places = usagePlaces(usage)
      if (places.length) {
        refuse(
          `Não dá para excluir o agente ${agent.name}`,
          'Estes workflows e cargos usam o agente. Troque o agente neles, ou tire-o dos agentes de apoio do membro, antes:',
          places
        )
        return
      }
      confirm(
        `o agente ${agent.name}`,
        () => window.api.deleteAgent(agent.id),
        'Agente excluído.',
        onDone
      )
    },
    deleteSkill: (skill, agents, onDone) => {
      const users = skillUsers(skill.id, agents)
      if (users.length) {
        refuse(
          `Não dá para excluir a skill ${skill.name}`,
          'Estes agentes usam a skill. Tire a skill deles antes:',
          users.map((a) => a.name)
        )
        return
      }
      confirm(
        `a skill ${skill.name}`,
        () => window.api.deleteSkill(skill.id),
        'Skill excluída.',
        onDone
      )
    }
  }
}
