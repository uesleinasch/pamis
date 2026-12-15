import { useState } from 'react'
import { App, Button, Grid, Space, Tooltip, theme } from 'antd'
import { arrayMove } from '@dnd-kit/sortable'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { GroupDragButton, SortableGroups } from '@renderer/components/SortableGroups'
import { errorMessage } from '@renderer/components/settings/settingsStatus'

const ICON = { size: 14, strokeWidth: 1.75, 'aria-hidden': true } as const

interface SequenceListProps<T> {
  items: T[]
  label: string
  gap?: number
  onReorder: (ids: number[]) => Promise<void>
  children: (item: T, parts: { lead: React.ReactNode; moves: React.ReactNode }) => React.ReactNode
}

export function SequenceList<T extends { id: number; name: string }>({
  items,
  label,
  gap = 0,
  onReorder,
  children
}: SequenceListProps<T>): React.JSX.Element {
  const { token } = theme.useToken()
  const { message } = App.useApp()
  const narrow = Grid.useBreakpoint().sm === false
  const [moved, setMoved] = useState<{ from: T[]; to: T[] } | null>(null)
  const shown = moved?.from === items ? moved.to : items

  const move = (from: number, to: number): void => {
    const next = arrayMove(shown, from, to)
    setMoved({ from: items, to: next })
    onReorder(next.map((item) => item.id)).catch((error: unknown) => {
      setMoved(null)
      message.error(errorMessage(error))
    })
  }
  const indexOf = (key: string): number => shown.findIndex((item) => String(item.id) === key)

  return (
    <SortableGroups
      keys={shown.map((item) => String(item.id))}
      direction="vertical"
      onReorder={(active, over) => move(indexOf(active), indexOf(over))}
    >
      <div role="list" aria-label={label} style={{ display: 'flex', flexDirection: 'column', gap }}>
        {shown.map((item, index) => (
          <SortableGroups.Item key={item.id} id={String(item.id)}>
            <div role="listitem">
              {children(item, {
                lead: (
                  <>
                    {!narrow && <GroupDragButton label={item.name} />}
                    <span
                      style={{
                        flex: 'none',
                        minWidth: 20,
                        textAlign: 'right',
                        fontFamily: token.fontFamilyCode,
                        fontVariantNumeric: 'tabular-nums',
                        color: token.colorTextSecondary
                      }}
                    >
                      {index + 1}
                    </span>
                  </>
                ),
                moves: (
                  <Space.Compact style={{ flex: 'none' }}>
                    <Tooltip title="Subir">
                      <Button
                        size="small"
                        type="text"
                        aria-label={`Subir ${item.name}`}
                        disabled={index === 0}
                        icon={<ChevronUp {...ICON} />}
                        onClick={() => move(index, index - 1)}
                      />
                    </Tooltip>
                    <Tooltip title="Descer">
                      <Button
                        size="small"
                        type="text"
                        aria-label={`Descer ${item.name}`}
                        disabled={index === shown.length - 1}
                        icon={<ChevronDown {...ICON} />}
                        onClick={() => move(index, index + 1)}
                      />
                    </Tooltip>
                  </Space.Compact>
                )
              })}
            </div>
          </SortableGroups.Item>
        ))}
      </div>
    </SortableGroups>
  )
}
