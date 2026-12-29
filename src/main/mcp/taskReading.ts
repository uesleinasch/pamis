import type { TaskStatus } from '@shared/types'

export interface ReadingTask {
  id: number
  name: string
  status: TaskStatus
  notes_markdown: string
  has_drawing: boolean
}

export interface NoteReference {
  kind: 'task' | 'page'
  id: number
  label: string
}

export interface TaskReading {
  has_drawing: boolean
  open_subtasks: Array<Omit<ReadingTask, 'notes_markdown'> & { notes_markdown: string | null }>
  references: NoteReference[]
  must_read: string[]
  rules: string[]
}

export const TASK_RULES = [
  'Na primeira vez na task, antes de agir, leia tudo: as notas da task (notes_markdown), as de cada subtarefa aberta (open_subtasks), o histórico e cada item de must_read (desenhos e as tasks e páginas citadas nas notas). Não comece só pela descrição nem só pela task pai ou só pela subtarefa.',
  'Depois de compactar a conversa, ou ao voltar à task na mesma sessão, chame task_capsule com session_id e siga read_first, no lugar de reler tudo. Ao delegar, peça ao subagente que chame task_capsule sem session_id ou ponha o texto dela no pedido.',
  'Grave um checkpoint com task_history (action=add) a cada etapa concluída, na subtarefa em que ela aconteceu: summary, done, remaining, files e decisions.',
  'Decisão nova ou mudança de escopo vai para as notas da task (write_notes, mode=section); o progresso vai para o histórico.',
  'Mude o status pela work_session na hora em que ele muda: a subtarefa em andamento em executando, a concluída em finalizada, a que depende de alguém em aguardando.'
]

const MENTION = /@\[([^\]]*)\]\((task|page):(\d+)\)/g

export function noteReferences(markdown: string): NoteReference[] {
  return [...markdown.matchAll(MENTION)].map(([, label, kind, id]) => ({
    kind: kind as NoteReference['kind'],
    id: Number(id),
    label
  }))
}

export function taskReading(task: ReadingTask, subtasks: ReadingTask[]): TaskReading {
  const open = subtasks.filter((subtask) => subtask.status !== 'finalizada')
  const inScope = new Set([task.id, ...subtasks.map((subtask) => subtask.id)])
  const seen = new Set<string>()
  const references = [task, ...open]
    .flatMap((item) => noteReferences(item.notes_markdown))
    .filter((ref) => {
      const key = `${ref.kind}:${ref.id}`
      if ((ref.kind === 'task' && inScope.has(ref.id)) || seen.has(key)) return false
      seen.add(key)
      return true
    })

  return {
    has_drawing: task.has_drawing,
    open_subtasks: open.map((subtask) => ({
      ...subtask,
      notes_markdown: subtask.notes_markdown.trim() ? subtask.notes_markdown : null
    })),
    references,
    must_read: [
      ...[task, ...open]
        .filter((item) => item.has_drawing)
        .map((item) => `read_drawing task_id=${item.id}`),
      ...references.map((ref) =>
        ref.kind === 'task' ? `get_task id=${ref.id}` : `read_page page_id=${ref.id}`
      )
    ],
    rules: TASK_RULES
  }
}
