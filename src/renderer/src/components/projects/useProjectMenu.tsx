import { useCallback } from 'react'
import { useNavigate } from 'react-router-dom'
import { App, type MenuProps } from 'antd'
import {
  CircleCheck,
  Copy,
  FolderOpen,
  SendHorizontal,
  Trash2,
  TrendingUp,
  Trophy
} from 'lucide-react'
import {
  PROJECT_STATUS_LABELS,
  type Area,
  type Goal,
  type Project,
  type ProjectStatus
} from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { NO_AREA, deleteWarning } from './projectList'
import { NO_GOAL, goalMenuGroups } from './projectGoals'
import { deliveryBlock } from './projectDelivery'
import { useCopyProjectId } from './useCopyProjectId'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const
const STATUSES = Object.keys(PROJECT_STATUS_LABELS) as ProjectStatus[]

export function useProjectMenu(
  areas: Area[],
  goals: Goal[],
  onChanged: () => void,
  delivery: { open: ReadonlySet<number>; onDeliver: (project: Project) => void }
): (project: Project) => MenuProps {
  const navigate = useNavigate()
  const { message, modal } = App.useApp()
  const copyId = useCopyProjectId()

  return useCallback(
    (project: Project): MenuProps => {
      const save = (patch: Parameters<typeof window.api.updateProject>[1], text: string): void => {
        window.api
          .updateProject(project.id, patch)
          .then(() => {
            onChanged()
            message.success(text)
          })
          .catch((error) => message.error(errorMessage(error)))
      }
      const mark = (on: boolean, label: string): string => (on ? `✓ ${label}` : label)
      const blocked = deliveryBlock(project.status, delivery.open.has(project.id))
      return {
        items: [
          { key: 'open', icon: <FolderOpen {...ICON} />, label: 'Abrir' },
          {
            key: 'status',
            icon: <CircleCheck {...ICON} />,
            label: 'Marcar como',
            children: STATUSES.map((status) => ({
              key: `status:${status}`,
              label: mark(project.status === status, PROJECT_STATUS_LABELS[status])
            }))
          },
          {
            key: 'area',
            icon: <TrendingUp {...ICON} />,
            label: 'Área de foco',
            children: [
              ...areas.map((area) => ({
                key: `area:${area.id}`,
                label: mark(project.area_id === area.id, area.name)
              })),
              { key: 'area:', label: mark(!project.area_id, NO_AREA) }
            ]
          },
          {
            key: 'goal',
            icon: <Trophy {...ICON} />,
            label: 'Meta',
            children: [
              ...goalMenuGroups(goals, project.goal_id),
              { key: 'goal:', label: mark(!project.goal_id, NO_GOAL) }
            ]
          },
          {
            key: 'deliver',
            icon: <SendHorizontal {...ICON} />,
            label: 'Entregar projeto…',
            disabled: !!blocked,
            title: blocked ?? undefined
          },
          { type: 'divider' },
          { key: 'copy', icon: <Copy {...ICON} />, label: `Copiar #${project.id}` },
          { key: 'delete', icon: <Trash2 {...ICON} />, label: 'Excluir…', danger: true }
        ],
        onClick: ({ key, domEvent }) => {
          domEvent.stopPropagation()
          const [kind, value] = key.split(':')
          if (kind === 'open') navigate(`/project/${project.id}`)
          if (kind === 'status') {
            const status = value as ProjectStatus
            save({ status }, `${project.name}: ${PROJECT_STATUS_LABELS[status]}`)
          }
          if (kind === 'area') {
            const area = areas.find((a) => a.id === Number(value))
            save({ area_id: area?.id ?? null }, area ? `Área: ${area.name}` : NO_AREA)
          }
          if (kind === 'goal') {
            const goal = goals.find((g) => g.id === Number(value))
            save({ goal_id: goal?.id ?? null }, goal ? `Meta: ${goal.name}` : NO_GOAL)
          }
          if (kind === 'deliver') delivery.onDeliver(project)
          if (kind === 'copy') void copyId(project.id)
          if (kind === 'delete') {
            modal.confirm({
              title: `Excluir o projeto ${project.name}?`,
              content: deleteWarning(project),
              okText: 'Excluir',
              okButtonProps: { danger: true },
              cancelText: 'Cancelar',
              onOk: () =>
                window.api
                  .deleteProject(project.id)
                  .then(() => {
                    onChanged()
                    message.success('Projeto excluído')
                  })
                  .catch((error) => message.error(errorMessage(error)))
            })
          }
        }
      }
    },
    [areas, goals, onChanged, delivery, navigate, message, modal, copyId]
  )
}
