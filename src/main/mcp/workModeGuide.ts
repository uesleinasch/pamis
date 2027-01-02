import { z } from 'zod'
import { worktreeFolder } from '../runWorktree'
import type { Task } from '@shared/types'
import {
  MAX_SUBAGENTS,
  PORTAL_READER,
  PORTAL_WRITER,
  WORK_METHODS,
  exactModelId,
  modelAgentName,
  modelLabel,
  resolveWorkMode,
  type ResolvedWorkMode
} from '@shared/workMode'

const MODEL_ARG = z.string().refine((value) => exactModelId(value) !== null, {
  message: 'Informe o modelo com a versão, como Opus 5.6 ou claude-opus-5-6.'
})

export const WORK_MODE_ARG = z
  .strictObject({
    subagents: z.boolean().nullable().describe('Usar subagentes: a sessão principal orquestra.'),
    max_subagents: z.number().int().min(1).max(MAX_SUBAGENTS).nullable(),
    portal: z
      .boolean()
      .nullable()
      .describe(
        'Leitura pesada e código repetitivo vão para agentes em Haiku. Combina com method.'
      ),
    parallel: z
      .boolean()
      .nullable()
      .describe('Trabalho paralelo, cada frente no próprio worktree.'),
    method: z.enum(WORK_METHODS).nullable(),
    plan_model: MODEL_ARG.nullable().describe(
      'Modelo que escreve o plano; model é o que implementa. Mesma regra de versão exata.'
    ),
    model: MODEL_ARG.nullable().describe(
      'Versão exata: "Opus 5.6" ou "claude-opus-5-6". Apelido (opus) é recusado.'
    )
  })
  .partial()

type ModeTask = Pick<Task, 'id' | 'name' | 'work_mode' | 'parent_work_mode' | 'project_work_mode'> &
  Partial<Pick<Task, 'status' | 'blocked_by' | 'worktree_dir' | 'git_branch'>>

export interface ParallelSubtasks {
  free: Pick<Partial<Task>, 'id' | 'name' | 'status'>[]
  waiting: { id: number; name: string; waits_for: number[] }[]
}

type SubtaskModel = { id: number; model: string; agent: string }

export interface WorkModeView {
  settings: Partial<ResolvedWorkMode>
  subtask_models?: SubtaskModel[]
  parallel_subtasks?: ParallelSubtasks
  instructions: string[]
}

function modelInstruction(model: string): string {
  const agent = modelAgentName(model)
  return `Modelo: ${modelLabel(model)} (${model}). Se esta sessão já roda nele, siga. Senão, delegue a execução ao agente ${agent} pela ferramenta Agent (subagent_type ${agent}), sem passar o parâmetro model, que só aceita apelido. Se o agente não existir nesta sessão, avise o usuário: ele passa a valer numa sessão nova, ou a sessão pode ser aberta com claude --model ${model}. Não troque por outra versão sem dizer.`
}

// A cápsula também chega a subagentes: a delegação cabe só à sessão principal.
function modelSummary(model: string): string {
  const agent = modelAgentName(model)
  return `Modelo: ${modelLabel(model)}. Se a sessão principal não roda nele, ela delega a execução ao agente ${agent} (subagent_type ${agent}), sem o parâmetro model.`
}

const MISSING_AGENT =
  'Se o agente de um desses modelos não existir nesta sessão, avise o usuário: ele passa a valer numa sessão nova. Não troque por outra versão sem dizer.'

function planRule(model: string): ModeRule {
  const agent = modelAgentName(model)
  const label = modelLabel(model)
  return {
    summary: `Planejamento em ${label}: se a sessão principal não roda nele, ela delega o plano ao agente ${agent}, sem o parâmetro model.`,
    instructions: [
      `Planejamento em ${label} (${model}): se esta sessão não roda nele, delegue o plano ao agente ${agent} (subagent_type ${agent}), sem o parâmetro model; o plano sai com cada subtarefa completa (objetivo, arquivos, passos, testes, aceite).`
    ]
  }
}

function buildRule(model: string): ModeRule {
  const agent = modelAgentName(model)
  const label = modelLabel(model)
  return {
    summary: `Implementação em ${label}: se a sessão principal não roda nele, ela delega cada subtarefa ao agente ${agent}, sem o parâmetro model.`,
    instructions: [
      `Implementação em ${label} (${model}): se esta sessão não roda nele, delegue cada subtarefa, ou a própria task se ela não tiver subtarefas, ao agente ${agent} (subagent_type ${agent}), sem o parâmetro model.`
    ]
  }
}

function modelRules(plan: string | null, model: string | null): ModeRule[] {
  if (plan && plan !== model) {
    return [planRule(plan), ...(model ? [buildRule(model)] : []), { instructions: [MISSING_AGENT] }]
  }
  return model ? [{ summary: modelSummary(model), instructions: [modelInstruction(model)] }] : []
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

function parallelInstructions(task: ModeTask): string[] {
  const dir = task.worktree_dir
  const folder = `.claude/worktrees/${worktreeFolder(task)}`
  return [
    dir
      ? `Trabalho paralelo ligado: esta task já tem worktree em ${dir}${task.git_branch ? `, na branch ${task.git_branch}` : ''}. Trabalhe nele, não na pasta principal. Se a pasta não existir mais, recrie com git worktree add na mesma branch.`
      : `Trabalho paralelo ligado: antes da primeira mudança, crie um git worktree só desta task em ${folder}, a partir da raiz do repositório principal: git worktree add "${folder}" -b <branch da task> <branch base>. Confira com git check-ignore se a pasta é ignorada; se não for, acrescente .claude/worktrees/ ao .git/info/exclude. Grave na task com update_task (worktree_dir com o caminho absoluto, e git_branch): a próxima sessão volta para ele.`,
    'Worktree novo não tem as dependências nem os arquivos ignorados pelo git: instale com o comando do projeto dentro dele antes de testar.',
    'Integre uma task por vez: atualize a branch com a base, rode os testes, integre e só então passe para a próxima, que se atualiza com a base nova. Conflito se resolve sem descartar o trabalho da outra task.',
    'Depois de integrado e com git status limpo, rode git worktree remove, sem --force, e update_task (worktree_dir: null). Worktree com mudança ou commit não integrado nunca é apagado sem o usuário pedir.'
  ]
}

function parallelSubtasks(subtasks: ModeTask[]): ParallelSubtasks {
  const blockers = (subtask: ModeTask): number[] => subtask.blocked_by ?? []
  return {
    free: subtasks
      .filter((subtask) => blockers(subtask).length === 0)
      .map(({ id, name, status }) => ({ id, name, status })),
    waiting: subtasks
      .filter((subtask) => blockers(subtask).length > 0)
      .map((subtask) => ({ id: subtask.id, name: subtask.name, waits_for: blockers(subtask) }))
  }
}

const PORTAL_INSTRUCTIONS = [
  `Portal ligado: você raciocina e decide; leitura pesada e código repetitivo vão para os agentes ${PORTAL_READER} e ${PORTAL_WRITER}, pela ferramenta Agent, sem o parâmetro model. Com subagentes ligados, estes dois têm preferência nesse trabalho.`,
  `Para entender um arquivo com mais de 350 linhas, ou responder algo que cruza 3 ou mais arquivos, passe ao ${PORTAL_READER} a pergunta e os caminhos, em vez de ler os arquivos inteiros.`,
  `Para testes e código que segue um padrão já existente, passe ao ${PORTAL_WRITER} a especificação, um arquivo de referência e o destino. Confira rodando os testes, sem reler tudo.`,
  'Não delegue a eles depuração, decisão de arquitetura, código crítico de segurança nem edição de trecho.',
  'Confira no código só o que muda a decisão ou vai virar edição, lendo o trecho com offset e limit.',
  'Se esses agentes não existirem nesta sessão, avise o usuário que eles passam a valer numa sessão nova e siga sem eles.'
]

const METHOD_TEXT = {
  tdd: 'Método TDD: escreva primeiro o teste que falha, faça passar com o mínimo de código e só então refatore. Um comportamento por vez.',
  sdd: 'Método SDD: escreva primeiro a especificação (comportamento, limites e critérios de aceite) nas notas da task e só implemente depois que o usuário aprovar.'
}

interface ModeRule {
  summary?: string
  instructions: string[]
}

function subtaskModelsOf(model: string | null, openSubtasks: ModeTask[]): SubtaskModel[] {
  return openSubtasks.flatMap((subtask) => {
    const own = resolveWorkMode(subtask).model.value
    return own && own !== model ? [{ id: subtask.id, model: own, agent: modelAgentName(own) }] : []
  })
}

function modeRules(
  task: ModeTask,
  mode: ResolvedWorkMode,
  subtaskModels: SubtaskModel[],
  showQueue: boolean
): ModeRule[] {
  const max = mode.max_subagents.value
  const method = mode.method.value
  const rules: ModeRule[] = [
    ...modelRules(mode.plan_model.value, mode.model.value),
    ...(mode.parallel.value || mode.subagents.value
      ? [
          {
            instructions: [
              'Leia parallel_guide antes da primeira mudança: ele detalha as instruções abaixo.'
            ]
          }
        ]
      : []),
    ...(mode.subagents.value
      ? [
          {
            summary: `No máximo ${max} ${max === 1 ? 'subagente' : 'subagentes'} ao mesmo tempo. Commit, push e merge na sessão principal.`,
            instructions: orchestration(max, mode.parallel.value)
          }
        ]
      : []),
    ...(mode.portal.value
      ? [
          {
            summary: `Portal: leitura pesada com ${PORTAL_READER}, código repetitivo com ${PORTAL_WRITER}.`,
            instructions: PORTAL_INSTRUCTIONS
          }
        ]
      : []),
    ...(mode.parallel.value
      ? [
          {
            summary: 'Trabalho paralelo: worktree só desta task.',
            instructions: parallelInstructions(task)
          }
        ]
      : []),
    ...(showQueue
      ? [
          {
            instructions: [
              'Em parallel_subtasks, free pode andar ao mesmo tempo, cada uma no próprio worktree; a que está em executando já tem alguém nela. waiting só começa quando as de waits_for forem finalizadas.'
            ]
          }
        ]
      : []),
    ...(method === 'auto'
      ? []
      : [{ summary: `Método ${method.toUpperCase()}.`, instructions: [METHOD_TEXT[method]] }]),
    ...(subtaskModels.length > 0
      ? [
          {
            summary: `Subtarefas com modelo próprio: ${subtaskModels.map(({ id, agent }) => `#${id} no agente ${agent}`).join(', ')}.`,
            instructions: [
              'As subtarefas em subtask_models têm modelo próprio: delegue cada uma ao agente indicado, sem o parâmetro model.'
            ]
          }
        ]
      : [])
  ]
  if (rules.length > 0 || mode.method.source === 'default') return rules
  return [
    {
      summary: 'Método automático.',
      instructions: ['Método automático: escolha o método e diga ao usuário qual usou.']
    }
  ]
}

/** O modo de trabalho numa linha; vazio sem modo definido. */
export function workModeSummary(task: ModeTask, openSubtasks: ModeTask[] = []): string {
  const mode = resolveWorkMode(task)
  return modeRules(task, mode, subtaskModelsOf(mode.model.value, openSubtasks), false)
    .flatMap(({ summary }) => summary ?? [])
    .join(' ')
}

export function workModeView(
  task: ModeTask,
  openSubtasks: ModeTask[],
  openSiblings: ModeTask[] = []
): WorkModeView | null {
  const mode = resolveWorkMode(task)
  const subtaskModels = subtaskModelsOf(mode.model.value, openSubtasks)
  const queue = openSubtasks.length > 0 ? openSubtasks : openSiblings
  const showQueue = mode.parallel.value && queue.length > 0
  const instructions = modeRules(task, mode, subtaskModels, showQueue).flatMap(
    (rule) => rule.instructions
  )
  if (instructions.length === 0) return null

  return {
    settings: Object.fromEntries(
      Object.entries(mode).filter(([, option]) => option.source !== 'default')
    ),
    ...(subtaskModels.length > 0 && { subtask_models: subtaskModels }),
    ...(showQueue && { parallel_subtasks: parallelSubtasks(queue) }),
    instructions
  }
}
