import { Badge, Button, Flex, Modal, Tag, Typography, theme } from 'antd'
import { CalendarDays, Database, Plug, Type, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { BRAND_FULL_NAME, PamisLogo } from './PamisLogo'

export type McpMigrationState = 'antigo' | 'migrando' | 'migrado' | 'erro'

export interface BrandNoticeMcp {
  state: McpMigrationState
  migrate: () => void
  openMcpSettings: () => void
}

function McpMigrationLine({ mcp }: { mcp: BrandNoticeMcp }): React.JSX.Element {
  if (mcp.state === 'erro') {
    return (
      <Typography.Text
        type="danger"
        role="alert"
        style={{ display: 'block', fontSize: 13, marginTop: 6 }}
      >
        Não foi possível migrar.{' '}
        <Typography.Link onClick={mcp.openMcpSettings}>Ver em Servidor MCP</Typography.Link>
      </Typography.Text>
    )
  }
  if (mcp.state === 'migrado') {
    return (
      <Tag variant="filled" style={{ margin: '8px 0 0' }}>
        <Badge status="success" /> Claude Code já usa pamis
      </Tag>
    )
  }
  return (
    <Button
      size="small"
      loading={mcp.state === 'migrando'}
      onClick={mcp.migrate}
      style={{ marginTop: 8 }}
    >
      Migrar para pamis
    </Button>
  )
}

export function BrandNoticeModal({
  open,
  onClose,
  mcp
}: {
  open: boolean
  onClose: () => void
  mcp?: BrandNoticeMcp
}): React.JSX.Element {
  const { token } = theme.useToken()
  const rows: { icon: LucideIcon; title: ReactNode; desc: string; extra?: ReactNode }[] = [
    {
      icon: Type,
      title: 'Nome novo',
      desc: 'Janela, bandeja, notificações e o atalho no menu de aplicativos dizem Pamis.'
    },
    {
      icon: Plug,
      title: (
        <>
          Servidor MCP agora é <span style={{ fontFamily: token.fontFamilyCode }}>pamis</span>
        </>
      ),
      desc: 'Peça ao assistente "salve na Pamis". Em outros clientes MCP, troque o nome na configuração de cada um.',
      extra: mcp ? <McpMigrationLine mcp={mcp} /> : undefined
    },
    {
      icon: CalendarDays,
      title: 'Google e Notion',
      desc: 'A agenda do Google e a página dos cadernos no Notion passam a se chamar Pamis, sem perder eventos nem páginas.'
    },
    {
      icon: Database,
      title: 'Seus dados',
      desc: 'Tarefas, notas, tempos, backups e configurações continuam na mesma pasta. Nada a fazer.'
    }
  ]

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width={520}
      destroyOnHidden
      title={<PamisLogo size={28} />}
      footer={
        <Button type="primary" onClick={onClose}>
          Entendi
        </Button>
      }
    >
      <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: -4 }}>
        {BRAND_FULL_NAME}
      </Typography.Text>
      <Typography.Title level={4} style={{ margin: '16px 0 4px' }}>
        CrafyTask agora é Pamis
      </Typography.Title>
      <Typography.Paragraph type="secondary" style={{ margin: '0 0 16px' }}>
        Só o nome mudou. O app continua o mesmo, com tudo o que você já guardou.
      </Typography.Paragraph>
      <Flex vertical gap={14}>
        {rows.map(({ icon: Icon, title, desc, extra }, i) => (
          <div
            key={i}
            style={{
              display: 'grid',
              gridTemplateColumns: '16px minmax(0, 1fr)',
              gap: 12,
              alignItems: 'start',
              overflowWrap: 'anywhere'
            }}
          >
            <span style={{ color: token.colorTextTertiary, display: 'inline-flex', paddingTop: 3 }}>
              <Icon size={16} aria-hidden />
            </span>
            <div style={{ minWidth: 0 }}>
              <Typography.Text strong style={{ display: 'block', fontWeight: 500 }}>
                {title}
              </Typography.Text>
              <Typography.Text type="secondary" style={{ display: 'block', fontSize: 13 }}>
                {desc}
              </Typography.Text>
              {extra}
            </div>
          </div>
        ))}
      </Flex>
    </Modal>
  )
}
