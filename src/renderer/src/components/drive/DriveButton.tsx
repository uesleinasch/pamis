import { useEffect, useState } from 'react'
import { App, Button, Dropdown, Tooltip, Typography, theme } from 'antd'
import type { MenuProps } from 'antd'
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, ExternalLink } from 'lucide-react'
import type { DriveTarget, DriveTargetStatus } from '@shared/types'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const

interface DriveButtonProps {
  target: DriveTarget
  what: 'Nota' | 'Página'
  beforeSend?: () => Promise<void>
}

function withoutPeriod(text: string): string {
  return text.replace(/[.\s]+$/, '')
}

function tooltipFor(status: DriveTargetStatus | null, auto: boolean): string {
  if (!status || status.state === 'idle') return 'Enviar ao Google Drive, na pasta Pamis'
  if (status.state === 'sending') return 'Enviando ao Google Drive…'
  if (status.state === 'error') {
    return `Não foi possível enviar ao Google Drive: ${withoutPeriod(status.error ?? 'erro desconhecido')}. Clique para tentar de novo.`
  }
  return `No Google Drive em ${status.path}.${auto ? ' Atualiza a cada salvamento.' : ''}`
}

export function DriveButton({ target, what, beforeSend }: DriveButtonProps): React.JSX.Element {
  const { message } = App.useApp()
  const { token } = theme.useToken()
  const { kind, id } = target
  const auto = kind === 'task'
  const [status, setStatus] = useState<DriveTargetStatus | null>(null)

  useEffect(() => {
    setStatus(null)
    let alive = true
    const load = (): void => {
      window.api
        .driveStatus({ kind, id })
        .then((next) => {
          if (alive) setStatus(next)
        })
        .catch(console.error)
    }
    load()
    const off = window.api.onDriveStatus((eventTarget, next) => {
      if (eventTarget.kind === kind && eventTarget.id === id) {
        if (next) setStatus(next)
        else load()
      } else if (eventTarget.kind === 'notebook' && kind === 'page') {
        load()
      }
    })
    return () => {
      alive = false
      off()
    }
  }, [kind, id])

  const openUrl = (url: string | null): void => {
    if (!url) return
    window.api.appOpenExternal(url).catch((error) => message.error(errorMessage(error)))
  }

  const send = async (): Promise<void> => {
    setStatus((current) =>
      current
        ? { ...current, state: 'sending', error: null }
        : { state: 'sending', linked: false, path: null, url: null, error: null }
    )
    try {
      await beforeSend?.()
      const google = await window.api.gcalGetStatus()
      if (!google.connected || !google.permissions.drive) {
        message.info('Conclua no navegador que acabou de abrir.')
      }
      const next = await window.api.driveSend({ kind, id })
      setStatus(next)
      message.success({
        content: (
          <span>
            {what} enviada ao Google Drive ·{' '}
            <Typography.Link onClick={() => openUrl(next.url)}>Abrir no Drive</Typography.Link>
          </span>
        )
      })
    } catch (error) {
      message.error(errorMessage(error))
      setStatus(await window.api.driveStatus({ kind, id }).catch(() => null))
    }
  }

  const stop = async (): Promise<void> => {
    try {
      setStatus(await window.api.driveUnlink({ kind, id }))
      message.success('A nota não vai mais para o Google Drive. O arquivo que já está lá fica.')
    } catch (error) {
      message.error(errorMessage(error))
    }
  }

  const state = status?.state ?? 'idle'
  const icon =
    state === 'linked' ? (
      <CloudCheck {...ICON} />
    ) : state === 'error' ? (
      <CloudAlert {...ICON} color={token.colorWarning} />
    ) : (
      <CloudUpload {...ICON} />
    )

  const button = (
    <Button
      type="text"
      aria-label={state === 'linked' ? 'Google Drive' : 'Enviar ao Google Drive'}
      loading={state === 'sending'}
      icon={icon}
      onClick={state === 'linked' ? undefined : () => void send()}
    />
  )

  if (state !== 'linked') return <Tooltip title={tooltipFor(status, auto)}>{button}</Tooltip>

  const items: MenuProps['items'] = [
    { key: 'open', icon: <ExternalLink {...ICON} />, label: 'Abrir no Google Drive' },
    { key: 'send', icon: <CloudUpload {...ICON} />, label: 'Enviar agora' },
    ...(auto ? [{ key: 'stop', icon: <CloudOff {...ICON} />, label: 'Parar de atualizar' }] : [])
  ]
  const onClick: MenuProps['onClick'] = ({ key }) => {
    if (key === 'open') openUrl(status?.url ?? null)
    else if (key === 'send') void send()
    else if (key === 'stop') void stop()
  }

  return (
    <Tooltip title={tooltipFor(status, auto)}>
      <Dropdown trigger={['click']} menu={{ items, onClick }}>
        {button}
      </Dropdown>
    </Tooltip>
  )
}
