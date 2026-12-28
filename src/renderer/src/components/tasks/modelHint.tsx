import type { ReactNode } from 'react'
import { Typography } from 'antd'
import { exactModelId } from '@shared/workMode'

export const lacksVersion = (value: string | null | undefined): boolean =>
  !!value && !exactModelId(value)

export function modelHint(value: string | null | undefined, hint?: string): ReactNode {
  return lacksVersion(value) ? (
    <Typography.Text type="warning" style={{ fontSize: 'inherit' }}>
      Sem versão, o Claude Code usa a que ele escolher. Escolha a versão exata.
    </Typography.Text>
  ) : (
    hint
  )
}
