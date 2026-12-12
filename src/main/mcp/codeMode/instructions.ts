import { MCP_INSTRUCTIONS } from '../instructions'

export const CODE_MODE_PREAMBLE = `Este servidor da Pamis está no modo código: há só duas ferramentas, api_search e execute.
- Toda ferramenta citada abaixo (briefing, work_session, get_task, task_history…) é um método de pamis dentro do script do execute, com os mesmos argumentos: await pamis.work_session({ action: 'start', task_id: 12 }).
- Antes de usar uma ferramenta pela primeira vez, peça a assinatura dela com api_search (names ou query).
- Junte num execute só os passos que dependem um do outro (ex.: pamis.work_session start e cada item de must_read) e devolva só o que precisa: filtre e resuma no script.
- As regras de trabalho abaixo valem iguais: começar, pausar e concluir por pamis.work_session, e um checkpoint com pamis.task_history (action=add) a cada etapa.
- needs_confirmation interrompe o script: mostre o preview ao usuário e repita a chamada com o confirm_token em outro execute. O token não vale no mesmo execute.
- Erro de ferramenta é exceção, com e.code, e.message e e.data.
- Em pamis.feed action=wait, passe timeout_seconds menor que o do execute e trate still_waiting. Não fique em laço consultando pamis.workflow_runs: consulte de novo em outro execute.
- O script não tem rede, arquivos, require nem timers.`

export const CODE_MODE_INSTRUCTIONS = `${CODE_MODE_PREAMBLE}\n\n${MCP_INSTRUCTIONS}`

export const CODE_MODE_PROMPT_SUFFIX =
  'Neste servidor cada ferramenta citada é um método de pamis dentro de execute (await pamis.work_session({ ... })); peça a assinatura com api_search e junte os passos dependentes num execute só, mas confirme sempre em outro execute.'
