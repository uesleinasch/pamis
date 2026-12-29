import { Tooltip, type MenuProps } from 'antd'
import { Download } from 'lucide-react'

export const NOT_REGISTERED = 'Ponha em uso num time ou workflow antes de exportar.'
export const CHANGED_ELSEWHERE = 'Resolva antes o aviso de mudança fora desta tela.'

type MenuItem = NonNullable<MenuProps['items']>[number]

export const exportMenuItem = (onExport: () => void, blocked: string | null = null): MenuItem => ({
  key: 'export',
  icon: <Download size={14} strokeWidth={1.75} aria-hidden />,
  label: blocked ? (
    <Tooltip title={blocked} placement="left">
      <span>Exportar…</span>
    </Tooltip>
  ) : (
    'Exportar…'
  ),
  disabled: blocked !== null,
  onClick: ({ domEvent }) => {
    // O modal pega o foco ainda no keydown: sem isto, o mesmo Enter aciona o X e o fecha.
    domEvent.preventDefault()
    onExport()
  }
})
