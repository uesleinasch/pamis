import { useEffect, useRef } from 'react'
import { Button, Empty, Flex } from 'antd'
import { Check, Pencil, X } from 'lucide-react'
import type { MemorySuggestionView } from '@shared/memory'
import type { Project } from '@shared/types'
import { useParentTask } from '@renderer/hooks/useParentTask'
import { ICON, SUGGESTION_META } from './memoryMeta'
import { MemoryKindLabel, MemoryScope, MemorySimilar } from './MemoryParts'
import { MemoryTaskLink } from './MemoryTaskLink'
import { daysLeft } from './memoryView'

interface MemoryReviewActions {
  projects: Map<number, Project>
  busy: boolean
  onAccept: (suggestion: MemorySuggestionView) => void
  onReplace: (suggestion: MemorySuggestionView, oldId: number) => void
  onEdit: (suggestion: MemorySuggestionView) => void
  onRefuse: (suggestion: MemorySuggestionView) => void
}

function MemoryReviewItem({
  suggestion,
  projects,
  busy,
  onAccept,
  onReplace,
  onEdit,
  onRefuse
}: MemoryReviewActions & { suggestion: MemorySuggestionView }): React.JSX.Element {
  const task = useParentTask(suggestion.task_id)
  const { icon: Icon, label } = SUGGESTION_META[suggestion.origin]
  const { similar } = suggestion
  const left = daysLeft(suggestion.expires_at, new Date())
  return (
    <article className="ct-mem-review" aria-label={suggestion.text}>
      <div className="ct-mem-meta">
        <span className="ct-mem-type">
          <Icon {...ICON} />
          {label}
        </span>
        {task && typeof task === 'object' && (
          <span className="ct-mem-task">
            <MemoryTaskLink task={task} />
          </span>
        )}
        <span className={left <= 7 ? 'ct-mem-left soon' : 'ct-mem-left'}>
          Expira em <span className="ct-wf-mono">{left}</span> {left === 1 ? 'dia' : 'dias'}
        </span>
      </div>
      <div className="ct-mem-text">{suggestion.text}</div>
      <Flex gap="6px 12px" wrap align="center" style={{ minWidth: 0 }}>
        <MemoryKindLabel kind={suggestion.kind} />
        <MemoryScope
          projectId={suggestion.project_id}
          folder={suggestion.folder}
          projects={projects}
        />
      </Flex>
      {similar ? (
        <MemorySimilar
          fact={similar}
          busy={busy}
          onReplace={() => onReplace(suggestion, similar.id)}
          onKeep={() => onAccept(suggestion)}
        >
          <Button
            size="small"
            icon={<Pencil {...ICON} />}
            disabled={busy}
            onClick={() => onEdit(suggestion)}
          >
            Editar
          </Button>
          <Button
            size="small"
            type="text"
            icon={<X {...ICON} />}
            disabled={busy}
            onClick={() => onRefuse(suggestion)}
          >
            Recusar
          </Button>
        </MemorySimilar>
      ) : (
        <Flex gap={8} wrap>
          <Button
            type="primary"
            icon={<Check {...ICON} />}
            disabled={busy}
            onClick={() => onAccept(suggestion)}
          >
            Aceitar
          </Button>
          <Button icon={<Pencil {...ICON} />} disabled={busy} onClick={() => onEdit(suggestion)}>
            Editar
          </Button>
          <Button
            type="text"
            icon={<X {...ICON} />}
            disabled={busy}
            onClick={() => onRefuse(suggestion)}
          >
            Recusar
          </Button>
        </Flex>
      )}
    </article>
  )
}

export function MemoryReview({
  suggestions,
  ...actions
}: MemoryReviewActions & { suggestions: MemorySuggestionView[] }): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const shown = useRef(suggestions.length)
  useEffect(() => {
    const removed = suggestions.length < shown.current
    shown.current = suggestions.length
    if (removed && document.activeElement === document.body) list.current?.focus()
  }, [suggestions.length])
  return (
    <div ref={list} tabIndex={-1} role="group" aria-label="Sugestões para revisar">
      {suggestions.length === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          style={{ marginTop: 48 }}
          description="Nada para revisar. Novas sugestões chegam quando uma tarefa é concluída."
        />
      ) : (
        <div className="ct-mem-reviews">
          {suggestions.map((suggestion) => (
            <MemoryReviewItem key={suggestion.id} suggestion={suggestion} {...actions} />
          ))}
        </div>
      )}
    </div>
  )
}
