import { Button, Divider, Empty, Flex, Tooltip, Typography, theme } from 'antd'
import {
  Link as LinkIcon,
  ListTodo,
  Mail,
  MailOpen,
  Settings,
  SquareArrowOutUpRight,
  Trash2,
  UsersRound,
  Waypoints,
  type LucideIcon
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { isFeedDeletable } from '@shared/feed'
import type { FeedItem } from '@shared/types'
import {
  FEED_DELETE_BLOCKED_TIP,
  feedDate,
  feedDayLabel,
  feedOriginText,
  feedTarget,
  feedTime,
  isFeedPending,
  type FeedTargetKind
} from '@renderer/lib/feedView'
import { Field, Section } from '@renderer/components/shell/SectionHeader'
import { TeamLabel } from '@renderer/components/teams/TeamLabel'
import { FeedAnswer } from './FeedAnswer'
import { FeedIcon } from './FeedIcon'
import { feedIcon } from './feedIcons'
import { FeedStateChip } from './FeedStateChip'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const TARGET_ICON: Record<FeedTargetKind, LucideIcon> = {
  run: Waypoints,
  task: ListTodo,
  team: UsersRound,
  workflow: Waypoints,
  settings: Settings,
  other: SquareArrowOutUpRight
}

interface FeedDetailProps {
  item: FeedItem | null
  onToggleRead: (item: FeedItem) => void
  onDelete: (item: FeedItem) => void
  onNavigate?: () => void
}

export function FeedDetail({
  item,
  onToggleRead,
  onDelete,
  onNavigate
}: FeedDetailProps): React.JSX.Element {
  const { token } = theme.useToken()
  const navigate = useNavigate()
  if (!item) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        style={{ marginTop: 48 }}
        description="Este item não existe mais."
      />
    )
  }
  const go = (route: string): void => {
    void navigate(route)
    onNavigate?.()
  }
  const link = (route: string, text: React.ReactNode, title: string): React.JSX.Element => (
    <Typography.Link className="ct-ellipsis" title={title} onClick={() => go(route)}>
      {text}
    </Typography.Link>
  )
  const mono = { fontFamily: token.fontFamilyCode }
  const pending = isFeedPending(item)
  const target = feedTarget(item)
  const TargetIcon = target ? TARGET_ICON[target.kind] : null
  const unread = !item.read_at
  const blocked = !isFeedDeletable(item)
  const hasContext =
    item.workflow_id ||
    item.run_id ||
    item.step_label ||
    item.team_id ||
    item.member_id ||
    item.task_id

  return (
    <Flex vertical gap={14} style={{ minWidth: 0 }}>
      <Flex align="center" gap={8} wrap style={{ minWidth: 0 }}>
        <FeedIcon item={item} />
        <span
          className="ct-ellipsis"
          title={feedOriginText(item)}
          style={{ flex: '1 1 120px', fontSize: 13, color: token.colorTextSecondary }}
        >
          {feedOriginText(item)}
        </span>
        <FeedStateChip state={item.state} />
      </Flex>
      <div style={{ minWidth: 0 }}>
        <div
          role="heading"
          aria-level={2}
          style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere' }}
        >
          {item.title}
        </div>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {feedDayLabel(feedDate(item.created_at), new Date())} ·{' '}
          <span style={mono}>{feedTime(item)}</span>
        </Typography.Text>
      </div>
      {item.body && (
        <Typography.Paragraph
          style={{ margin: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}
        >
          {item.body}
        </Typography.Paragraph>
      )}
      {item.kind !== 'informativo' && (
        <Section icon={feedIcon(item)} title={pending ? 'Sua resposta' : 'Resposta'}>
          <FeedAnswer item={item} />
          {pending && item.run_id && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {item.kind === 'permissao'
                ? item.permission_rule
                  ? 'Só o passo que pediu recebe a resposta. "Sempre permitir" grava a regra nas ferramentas permitidas do workflow.'
                  : 'Só o passo que pediu recebe a resposta. Comando destrutivo pede a sua permissão a cada vez.'
                : 'O tempo esperando não conta no limite do passo. Pode fechar o app: a execução segue quando você responder.'}
            </Typography.Text>
          )}
        </Section>
      )}
      {hasContext ? (
        <Section icon={LinkIcon} title="Contexto">
          {item.workflow_id && (
            <Field label="Workflow">
              {link(
                `/workflows/${item.workflow_id}`,
                item.workflow_name ?? `#${item.workflow_id}`,
                item.workflow_name ?? ''
              )}
            </Field>
          )}
          {item.run_id && (
            <Field label="Execução">
              {link(
                `/workflows/runs/${item.run_id}`,
                <span style={mono}>#{item.run_id}</span>,
                `Execução #${item.run_id}`
              )}
            </Field>
          )}
          {item.step_label && (
            <Field label="Passo">
              {item.run_id ? (
                link(`/workflows/runs/${item.run_id}`, item.step_label, item.step_label)
              ) : (
                <span className="ct-ellipsis" title={item.step_label}>
                  {item.step_label}
                </span>
              )}
            </Field>
          )}
          {item.team_id && (
            <Field label="Time">
              {link(
                `/teams/${item.team_id}`,
                <TeamLabel
                  team={{ name: item.team_name ?? `#${item.team_id}`, color: item.team_color }}
                />,
                ''
              )}
            </Field>
          )}
          {item.member_id && (
            <Field label="Membro">
              <span className="ct-ellipsis" title={item.member_role ?? ''}>
                {item.team_id
                  ? link(`/teams/${item.team_id}`, item.member_role, item.member_role ?? '')
                  : item.member_role}
                {item.member_iterative && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {' '}
                    · modo iterativo
                  </Typography.Text>
                )}
              </span>
            </Field>
          )}
          {item.task_id && (
            <Field label="Tarefa">
              {link(
                `/task/${item.task_id}`,
                <>
                  <span style={mono}>#{item.task_id}</span> {item.task_name}
                </>,
                `#${item.task_id} ${item.task_name ?? ''}`
              )}
            </Field>
          )}
        </Section>
      ) : null}
      <Divider style={{ margin: '2px 0' }} />
      <Flex gap={8} wrap>
        {target && TargetIcon && (
          <Button icon={<TargetIcon {...ICON} />} onClick={() => go(target.route)}>
            {target.label}
          </Button>
        )}
        <Button
          icon={unread ? <MailOpen {...ICON} /> : <Mail {...ICON} />}
          onClick={() => onToggleRead(item)}
        >
          {unread ? 'Marcar como lido' : 'Marcar como não lido'}
        </Button>
        <Tooltip title={blocked ? FEED_DELETE_BLOCKED_TIP : null}>
          <span style={{ display: 'inline-flex', marginLeft: 'auto' }}>
            <Button
              danger
              icon={<Trash2 {...ICON} />}
              disabled={blocked}
              onClick={() => onDelete(item)}
            >
              Apagar
            </Button>
          </span>
        </Tooltip>
      </Flex>
      {blocked && (
        <Typography.Text type="secondary" style={{ fontSize: 12, marginTop: -6 }}>
          {FEED_DELETE_BLOCKED_TIP}.
        </Typography.Text>
      )}
    </Flex>
  )
}
