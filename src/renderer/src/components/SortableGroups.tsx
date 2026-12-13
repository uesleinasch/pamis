import { createContext, useContext } from 'react'
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DraggableAttributes,
  type DraggableSyntheticListeners
} from '@dnd-kit/core'
import { ImmediateKeyboardSensor } from '@renderer/lib/keyboardSensor'
import {
  SortableContext,
  horizontalListSortingStrategy,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Button, Tooltip, theme } from 'antd'
import { GripVertical } from 'lucide-react'

interface HandleBinding {
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
  setActivatorNodeRef: (element: HTMLElement | null) => void
}

const HandleContext = createContext<HandleBinding | null>(null)

interface SortableGroupsProps {
  keys: string[]
  direction: 'vertical' | 'horizontal'
  onReorder?: (activeKey: string, overKey: string) => void
  className?: string
  style?: React.CSSProperties
  children: React.ReactNode
}

export function SortableGroups({
  keys,
  direction,
  onReorder,
  className,
  style,
  children
}: SortableGroupsProps): React.JSX.Element {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(ImmediateKeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  const handleDragEnd = ({ active, over }: DragEndEvent): void => {
    if (!onReorder || !over || active.id === over.id) return
    onReorder(String(active.id), String(over.id))
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext
        items={keys}
        strategy={
          direction === 'vertical' ? verticalListSortingStrategy : horizontalListSortingStrategy
        }
        disabled={!onReorder}
      >
        <div className={className} style={style}>
          {children}
        </div>
      </SortableContext>
    </DndContext>
  )
}

interface SortableItemProps {
  id: string
  className?: string
  style?: React.CSSProperties
  children: React.ReactNode
}

function SortableItem({ id, className, style, children }: SortableItemProps): React.JSX.Element {
  const { token } = theme.useToken()
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging
  } = useSortable({ id })

  return (
    <div
      ref={setNodeRef}
      style={{
        ...style,
        transform: CSS.Translate.toString(transform),
        transition,
        opacity: isDragging ? 0.6 : 1,
        ...(isDragging
          ? { position: 'relative', zIndex: 10, boxShadow: token.boxShadowSecondary }
          : null)
      }}
      className={className}
    >
      <HandleContext.Provider value={{ attributes, listeners, setActivatorNodeRef }}>
        {children}
      </HandleContext.Provider>
    </div>
  )
}

SortableGroups.Item = SortableItem

export function GroupDragButton({ label }: { label: string }): React.JSX.Element | null {
  const binding = useContext(HandleContext)
  if (!binding) return null
  return (
    <Tooltip title="Arrastar para reordenar">
      <Button
        type="text"
        size="small"
        ref={binding.setActivatorNodeRef}
        {...binding.attributes}
        {...binding.listeners}
        onClick={(event) => event.stopPropagation()}
        aria-label={`Arrastar ${label} para reordenar`}
        icon={<GripVertical size={14} strokeWidth={1.75} aria-hidden />}
        style={{ cursor: 'grab', flex: 'none' }}
      />
    </Tooltip>
  )
}
