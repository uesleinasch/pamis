import type { CodeModePermission } from '@shared/types'
import { MCP_INSTRUCTIONS } from '../instructions'

const TOOLS_LINE: Record<CodeModePermission, string> = {
  perguntar: `há três ferramentas, api_search, execute e execute_write.
- execute só lê: chama apenas as ferramentas de leitura (api_search diz quais). Para criar, alterar ou apagar dados, use execute_write, que o usuário aprova a cada chamada; uma escrita dentro de execute falha com code forbidden. Leia com execute e junte as escritas num execute_write só.`,
  automatico: `há só duas ferramentas, api_search e execute.
- execute chama todas as ferramentas, de leitura e de escrita, sem pedir aprovação ao usuário.`
}

const SCRIPT_TOOL: Record<CodeModePermission, string> = {
  perguntar: 'do execute (ou do execute_write, quando grava)',
  automatico: 'do execute'
}

const WRITE_TOOL: Record<CodeModePermission, string> = {
  perguntar: 'execute_write',
  automatico: 'execute'
}

export function codeModePreamble(permission: CodeModePermission): string {
  return `Este servidor da Pamis está no modo código: ${TOOLS_LINE[permission]}
- Toda ferramenta citada abaixo (briefing, work_session, get_task, task_history…) é um método de pamis dentro do script ${SCRIPT_TOOL[permission]}, com os mesmos argumentos: await pamis.work_session({ action: 'start', task_id: 12 }).
- Antes de usar uma ferramenta pela primeira vez, peça a assinatura dela com api_search (names ou query).
- Junte num script só os passos que dependem um do outro (ex.: pamis.work_session start e cada item de must_read) e devolva só o que precisa: filtre e resuma no script.
- As regras de trabalho abaixo valem iguais: começar, pausar e concluir por pamis.work_session, e um checkpoint com pamis.task_history (action=add) a cada etapa.
- needs_confirmation interrompe o script: mostre o preview ao usuário e repita a chamada com o confirm_token em outro ${WRITE_TOOL[permission]}. O token não vale no mesmo script.
- Erro de ferramenta é exceção, com e.code, e.message e e.data.
- Em pamis.feed action=wait, passe timeout_seconds menor que o do script e trate still_waiting. Não fique em laço consultando pamis.workflow_runs: consulte de novo em outro script.
- O script não tem rede, arquivos, require nem timers.`
}

export function codeModeInstructions(permission: CodeModePermission): string {
  return `${codeModePreamble(permission)}\n\n${MCP_INSTRUCTIONS}`
}

export function codeModePromptSuffix(permission: CodeModePermission): string {
  const call =
    permission === 'perguntar'
      ? 'execute (await pamis.get_task({ ... })), ou de execute_write quando grava (await pamis.work_session({ ... }))'
      : 'execute (await pamis.work_session({ ... }))'
  return `Neste servidor cada ferramenta citada é um método de pamis dentro de ${call}; peça a assinatura com api_search e junte os passos dependentes num script só, mas confirme sempre em outro script.`
}
