import { z } from 'zod'
import type { Task } from '@shared/types'
import {
  MAX_SUBAGENTS,
  WORK_METHODS,
  exactModelId,
  modelAgentName,
  modelLabel,
  resolveWorkMode,
  type ResolvedWorkMode
} from '@shared/workMode'

export const WORK_MODE_ARG = z
  .strictObject({
    subagents: z.boolean().nullable().describe('Usar subagentes: a sessão principal orquestra.'),
    max_subagents: z.number().int().min(1).max(MAX_SUBAGENTS).nullable(),
    parallel: z
      .boolean()
      .nullable()
      .describe('Trabalho paralelo, cada frente no próprio worktree.'),
    method: z.enum(WORK_METHODS).nullable(),
    model: z
      .string()
      .refine((value) => exactModelId(value) !== null, {
        message: 'Informe o modelo com a versão, como Opus 5.6 ou claude-opus-5-6.'
      })
      .nullable()
      .describe('Versão exata: "Opus 5.6" ou "claude-opus-5-6". Apelido (opus) é recusado.')
  })
  .partial()

type ModeTask = Pick<Task, 'id' | 'name' | 'work_mode' | 'parent_work_mode' | 'project_work_mode'>

export interface WorkModeView {
  settings: Partial<ResolvedWorkMode>
  subtask_models?: { id: number; model: string; agent: string }[]
  instructions: string[]
}

function modelInstruction(model: string): string {
  const agent = modelAgentName(model)
  return `Modelo: ${modelLabel(model)} (${model}). Se esta sessão já roda nele, siga. Senão, delegue a execução ao agente ${agent} pela ferramenta Agent (subagent_type ${agent}), sem passar o parâmetro model, que só aceita apelido. Se o agente não existir nesta sessão, avise o usuário: ele passa a valer numa sessão nova, ou a sessão pode ser aberta com claude --model ${model}. Não troque por outra versão sem dizer.`
}

function orchestration(max: number, parallel: boolean): string[] {
  return [
    `Orquestre com subagentes, no máximo ${max} ao mesmo tempo. A sessão principal decide, delega e confere; o trabalho pesado vai para os subagentes.`,
    'Ficam na sessão principal: a Pamis, as perguntas ao usuário, commits, push e merge. Vão para subagente: leitura de código e docs, testes, implementação, revisão e investigação de falha.',
    'O subagente não vê a conversa. O pedido leva objetivo, critérios de aceite, arquivos a ler, decisões tomadas, limites, critério de pronto e as regras do projeto que valem para o trabalho. Ele devolve um resumo de até 30 linhas: o que fez, arquivos, resultado real dos testes, dúvidas e riscos.',
    parallel
      ? 'Só um subagente escreve por vez em cada worktree.'
      : 'Só um subagente escreve por vez na árvore de trabalho. Em paralelo, só leitura.',
    'Confira pelo git diff e pela saída dos testes, não só pelo resumo.'
  ]
}

const METHOD_TEXT = {
  tdd: 'Método TDD: escreva primeiro o teste que falha, faça passar com o mínimo de código e só então refatore. Um comportamento por vez.',
  sdd: 'Método SDD: escreva primeiro a especificação (comportamento, limites e critérios de aceite) nas notas da task e só implemente depois que o usuário aprovar.'
}

export function workModeView(task: ModeTask, openSubtasks: ModeTask[]): WorkModeView | null {
  const mode = resolveWorkMode(task)
  const model = mode.model.value
  const subtaskModels = openSubtasks.flatMap((subtask) => {
    const own = resolveWorkMode(subtask).model.value
    return own && own !== model ? [{ id: subtask.id, model: own, agent: modelAgentName(own) }] : []
  })

  const instructions = [
    ...(mode.subagents.value ? orchestration(mode.max_subagents.value, mode.parallel.value) : []),
    ...(mode.parallel.value
      ? [
          'Trabalho paralelo ligado: faça as mudanças num git worktree só desta task, com a branch dela, e não na pasta principal do repositório.'
        ]
      : []),
    ...(mode.method.value === 'auto' ? [] : [METHOD_TEXT[mode.method.value]]),
    ...(model ? [modelInstruction(model)] : []),
    ...(subtaskModels.length > 0
      ? [
          'As subtarefas em subtask_models têm modelo próprio: delegue cada uma ao agente indicado, sem o parâmetro model.'
        ]
      : [])
  ]
  if (instructions.length === 0) {
    if (mode.method.source === 'default') return null
    instructions.push('Método automático: escolha o método e diga ao usuário qual usou.')
  }

  return {
    settings: Object.fromEntries(
      Object.entries(mode).filter(([, option]) => option.source !== 'default')
    ),
    ...(subtaskModels.length > 0 && { subtask_models: subtaskModels }),
    instructions
  }
}
