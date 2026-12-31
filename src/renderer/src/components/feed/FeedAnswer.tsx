import { useMemo, useState } from 'react'
import { App, Button, Checkbox, Flex, Input, Select, Typography, theme } from 'antd'
import { suggestedCommands } from '@shared/commandRules'
import { Check, CircleCheck, Hourglass, Send, ShieldCheck, X } from 'lucide-react'
import type { FeedItem } from '@shared/types'
import { FEED_ANSWER_LIMIT } from '@shared/feed'
import { feedAnswerText, feedAnsweredAt } from '@renderer/lib/feedView'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

const TEXT_LIMIT = Math.min(2000, FEED_ANSWER_LIMIT)
const icon = (Icon: typeof Check): React.JSX.Element => <Icon size={16} strokeWidth={1.75} />

interface FeedAnswerProps {
  item: FeedItem
  size?: 'small'
}

export function FeedAnswer({ item, size }: FeedAnswerProps): React.JSX.Element | null {
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const [text, setText] = useState('')
  const [always, setAlways] = useState(false)
  const suggested = useMemo(() => {
    const command = /^Bash\((.+)\)$/s.exec(item.permission_rule ?? '')?.[1]
    return command ? suggestedCommands(command) : []
  }, [item.permission_rule])
  const [commands, setCommands] = useState(suggested)
  const [sending, setSending] = useState(false)

  if (item.kind === 'informativo' || !item.ask_state) return null
  const stop = (e: React.SyntheticEvent): void => e.stopPropagation()
  const line: React.CSSProperties = {
    display: 'flex',
    gap: 6,
    alignItems: 'baseline',
    fontSize: 13,
    color: token.colorTextSecondary,
    minWidth: 0
  }

  if (item.ask_state === 'respondida') {
    return (
      <div onClick={stop} style={line}>
        <span
          style={{
            color: token.colorSuccess,
            display: 'inline-flex',
            flex: 'none',
            alignSelf: 'center'
          }}
        >
          <CircleCheck size={14} strokeWidth={1.75} aria-hidden />
        </span>
        <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
          Você respondeu{' '}
          <b style={{ color: token.colorText, fontWeight: 500 }}>{feedAnswerText(item)}</b>
          {item.answer === 'sempre' ? ' (sempre neste workflow)' : ''} às{' '}
          <span style={{ fontFamily: token.fontFamilyCode }}>
            {feedAnsweredAt(item, new Date())}
          </span>
          .
        </span>
      </div>
    )
  }

  if (item.ask_state === 'expirada') {
    return (
      <div onClick={stop} style={line}>
        <span style={{ display: 'inline-flex', flex: 'none', alignSelf: 'center' }}>
          <Hourglass size={14} strokeWidth={1.75} aria-hidden />
        </span>
        <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>
          Expirou sem resposta.{item.expired_reason ? ` ${item.expired_reason}` : ''}
        </span>
      </div>
    )
  }

  const send = async (answer: string, rules?: string[]): Promise<void> => {
    setSending(true)
    try {
      await window.api.answerFeed(item.id, answer, rules)
      void message.success(
        item.run_id ? `Resposta enviada: a execução #${item.run_id} segue.` : 'Resposta enviada.'
      )
    } catch (error) {
      void message.error(`Não deu para responder: ${errorMessage(error)}`)
    } finally {
      setSending(false)
    }
  }

  if (item.kind === 'texto') {
    const value = text.trim()
    return (
      <div onClick={stop} style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
        <Input.TextArea
          size={size}
          autoSize={{ minRows: 2, maxRows: 6 }}
          maxLength={TEXT_LIMIT}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Sua resposta"
          aria-label={`Responder: ${item.title}`}
          disabled={sending}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && value) {
              e.preventDefault()
              void send(value)
            }
          }}
        />
        <Flex align="center" gap={8} justify="space-between" wrap="wrap">
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            Ctrl+Enter envia
          </Typography.Text>
          <Button
            size={size}
            type="primary"
            icon={icon(Send)}
            disabled={!value}
            loading={sending}
            onClick={() => void send(value)}
          >
            Responder
          </Button>
        </Flex>
      </div>
    )
  }

  if (item.kind === 'permissao') {
    const rule = item.permission_rule
    const byPart = always && suggested.length > 0
    return (
      <div onClick={stop} style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
        {item.permission_tool && (
          <div className="ct-feed-tool">
            <b>{item.permission_tool}</b>
            {item.permission_input && (
              <div style={{ color: token.colorTextSecondary }}>{item.permission_input}</div>
            )}
          </div>
        )}
        {rule && (
          <Checkbox checked={always} onChange={(e) => setAlways(e.target.checked)}>
            <span style={{ overflowWrap: 'anywhere', fontSize: 13 }}>
              {suggested.length ? (
                'Sempre permitir comandos assim neste workflow'
              ) : (
                <>
                  Sempre permitir{' '}
                  <span style={{ fontFamily: token.fontFamilyCode, fontSize: 12 }}>{rule} </span>
                  neste workflow
                </>
              )}
            </span>
          </Checkbox>
        )}
        {byPart && (
          <div>
            <Select
              mode="tags"
              size={size}
              open={false}
              suffix={null}
              value={commands}
              onChange={(next: string[]) =>
                setCommands([...new Set(next.map((c) => c.trim()).filter(Boolean))])
              }
              placeholder="Ex.: git log *"
              aria-label="Comandos liberados neste workflow"
              disabled={sending}
              style={{ width: '100%', fontFamily: token.fontFamilyCode }}
            />
            <Typography.Text
              type="secondary"
              style={{ fontSize: 12, display: 'block', marginTop: 4 }}
            >
              O <span style={{ fontFamily: token.fontFamilyCode }}>*</span> vale por qualquer final.
              Tire ou escreva outros. Comando destrutivo continua pedindo.
            </Typography.Text>
          </div>
        )}
        <Flex gap={8} wrap="wrap">
          <Button
            size={size}
            type="primary"
            icon={icon(ShieldCheck)}
            loading={sending}
            disabled={byPart && !commands.length}
            onClick={() =>
              void send(
                always && rule ? 'sempre' : 'permitir',
                byPart ? commands.map((c) => (c.startsWith('Bash(') ? c : `Bash(${c})`)) : undefined
              )
            }
          >
            Permitir
          </Button>
          <Button size={size} icon={icon(X)} disabled={sending} onClick={() => void send('negar')}>
            Negar
          </Button>
        </Flex>
      </div>
    )
  }

  return (
    <div onClick={stop}>
      <Flex gap={8} wrap="wrap">
        <Button
          size={size}
          type="primary"
          icon={icon(Check)}
          loading={sending}
          onClick={() => void send('sim')}
        >
          Confirmar
        </Button>
        <Button size={size} icon={icon(X)} disabled={sending} onClick={() => void send('nao')}>
          Negar
        </Button>
      </Flex>
    </div>
  )
}
