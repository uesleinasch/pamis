import { Form, InputNumber, Typography, theme } from 'antd'
import {
  Ban,
  CircleCheck,
  CirclePause,
  CirclePlay,
  Folder,
  Hourglass,
  SkipForward,
  type LucideIcon
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { ProjectDeliveryStatus, ProjectDeliveryTaskResult } from '@shared/types'
import { chipStyle } from '@renderer/components/chips/chipStyle'
import { LiveDot } from '@renderer/components/chips/LiveDot'
import { RunStateChip } from '@renderer/components/workflow/RunStateChip'
import { STATUS_COLORS } from '@renderer/theme/semantic'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { DELIVERY_STUCK_ID, deliveryRoute } from './projectDelivery'

type ChipMeta = { label: string; icon: LucideIcon; colors: (typeof STATUS_COLORS)['inbox'] }

const DELIVERY_STATES: Record<ProjectDeliveryStatus, ChipMeta> = {
  ativa: { label: 'Ativa', icon: CirclePlay, colors: STATUS_COLORS.executando },
  aguardando: { label: 'Aguardando', icon: Hourglass, colors: STATUS_COLORS.aguardando },
  pausada: { label: 'Pausada', icon: CirclePause, colors: STATUS_COLORS.aguardando },
  concluida: { label: 'Concluída', icon: CircleCheck, colors: STATUS_COLORS.finalizada },
  encerrada: { label: 'Encerrada', icon: Ban, colors: STATUS_COLORS.inbox }
}

const SKIPPED: ChipMeta = { label: 'Pulada', icon: SkipForward, colors: STATUS_COLORS.inbox }

function Chip({ meta, live }: { meta: ChipMeta; live?: boolean }): React.JSX.Element {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const { fg, bg } = meta.colors[mode]
  return (
    <span style={{ ...chipStyle(fg, bg, 'transparent', token.borderRadiusSM), flex: 'none' }}>
      <meta.icon size={13} strokeWidth={2} aria-hidden />
      {meta.label}
      {live && <LiveDot />}
    </span>
  )
}

export function DeliveryStateChip({
  status
}: {
  status: ProjectDeliveryStatus
}): React.JSX.Element {
  return <Chip meta={DELIVERY_STATES[status]} live={status === 'ativa'} />
}

export function DeliveryResultChip({
  result
}: {
  result: ProjectDeliveryTaskResult
}): React.JSX.Element {
  if (result === 'pulada') return <Chip meta={SKIPPED} />
  return <RunStateChip status={result === 'andando' ? 'fila' : result} />
}

export function DeliveryBudgetField({
  value,
  onChange,
  disabled,
  invalid
}: {
  value: number | null
  onChange: (value: number | null) => void
  disabled?: boolean
  invalid?: boolean
}): React.JSX.Element {
  return (
    <Form layout="vertical" component="div">
      <Form.Item
        label="Teto de gasto (opcional)"
        extra="Ao chegar no teto, a entrega pausa antes da próxima tarefa."
        style={{ marginBottom: 0 }}
      >
        <InputNumber
          min={0.5}
          step={0.5}
          precision={2}
          decimalSeparator=","
          prefix="US$"
          placeholder="Sem teto"
          disabled={disabled}
          status={invalid ? 'error' : undefined}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? DELIVERY_STUCK_ID : undefined}
          aria-label="Teto de gasto da entrega, em dólares"
          value={value}
          onChange={onChange}
          style={{ width: 200, maxWidth: '100%' }}
        />
      </Form.Item>
    </Form>
  )
}

export function DeliveryDirs({ dirs }: { dirs: string[] }): React.JSX.Element {
  return (
    <ul className="ct-deliver-dirs">
      {dirs.map((dir) => (
        <li key={dir} className="ct-wf-mono">
          {dir}
        </li>
      ))}
    </ul>
  )
}

export function DeliveryOrigin({
  projectId,
  projectName
}: {
  projectId: number
  projectName: string
}): React.JSX.Element {
  const navigate = useNavigate()
  const to = deliveryRoute(projectId)
  return (
    <Typography.Link
      className="ct-deliver-origin"
      href={`#${to}`}
      title={`Entrega do projeto ${projectName}`}
      onClick={(e) => {
        e.preventDefault()
        void navigate(to)
      }}
    >
      <Folder size={14} strokeWidth={1.75} aria-hidden style={{ flex: 'none' }} />
      <span className="ct-ellipsis">Projeto {projectName}</span>
    </Typography.Link>
  )
}
