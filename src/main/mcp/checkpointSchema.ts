import { z } from 'zod'
import { TASK_HISTORY_DECISION_LIMITS } from '../taskHistoryQueries'
import { WORK_FILE_LIMITS } from '../workFiles'

export const CHECKPOINT_FILES = z
  .array(
    z.object({
      path: z.string().max(WORK_FILE_LIMITS.path),
      why: z.string().max(WORK_FILE_LIMITS.why).optional()
    })
  )
  .max(WORK_FILE_LIMITS.files)
  .describe('Arquivos que importam para retomar: path relativo à pasta de trabalho e why (motivo).')

export const CHECKPOINT_DECISIONS = z
  .array(z.string().max(TASK_HISTORY_DECISION_LIMITS.text))
  .max(TASK_HISTORY_DECISION_LIMITS.count)
  .describe('Decisões tomadas, uma por item.')

export const CHECKPOINT_CORRECTIONS = z
  .array(z.string().max(TASK_HISTORY_DECISION_LIMITS.text))
  .max(TASK_HISTORY_DECISION_LIMITS.count)
  .describe(
    'O que o usuário corrigiu no seu trabalho e vale para as próximas tasks, uma correção por item.'
  )
