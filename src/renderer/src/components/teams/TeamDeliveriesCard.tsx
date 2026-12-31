import { Card, Typography, theme } from 'antd'
import { Folder } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { ProjectDelivery } from '@shared/types'
import { DeliveryStateChip } from '@renderer/components/projects/DeliveryParts'
import {
  deliveryRoute,
  isDeliveryOpen,
  teamDeliveryLine
} from '@renderer/components/projects/projectDelivery'
import { formatUsd } from '@renderer/components/workflow/workflowCentral'
import { CardTitle } from './TeamConfigTab'

export function TeamDeliveriesCard({
  deliveries
}: {
  deliveries: ProjectDelivery[]
}): React.JSX.Element | null {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  const open = deliveries.filter(isDeliveryOpen)
  if (!open.length) return null
  return (
    <Card
      size="small"
      title={<CardTitle icon={Folder}>Projetos entregues</CardTitle>}
      extra={
        <span className="ct-wf-mono" style={{ color: token.colorTextTertiary }}>
          {open.length}
        </span>
      }
    >
      <ul className="ct-deliver-rows" style={{ margin: 0 }}>
        {open.map((delivery) => {
          const line = teamDeliveryLine(delivery)
          const to = deliveryRoute(delivery.project_id)
          const now = line.now
            ? `Na vez: ${line.now.id !== null ? `#${line.now.id} ` : ''}${line.now.name}`
            : line.text
          return (
            <li key={delivery.id} className="ct-deliver-row">
              <span className="ct-deliver-name">
                <Typography.Link
                  ellipsis
                  title={delivery.project_name}
                  href={`#${to}`}
                  onClick={(e) => {
                    e.preventDefault()
                    void navigate(to)
                  }}
                  style={{ display: 'block', color: token.colorText, fontWeight: 500 }}
                >
                  {delivery.project_name}
                </Typography.Link>
                <Typography.Text
                  type="secondary"
                  ellipsis
                  title={now ?? undefined}
                  style={{ display: 'block', fontSize: 12 }}
                >
                  {line.now ? (
                    <>
                      Na vez:{' '}
                      {line.now.id !== null && <span className="ct-wf-mono">#{line.now.id}</span>}{' '}
                      {line.now.name}
                    </>
                  ) : (
                    line.text
                  )}
                </Typography.Text>
              </span>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {line.counts} · <span className="ct-wf-mono">{formatUsd(delivery.cost_usd)}</span>
              </Typography.Text>
              <DeliveryStateChip status={delivery.status} />
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
