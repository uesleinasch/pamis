# Decisões do usuário para as correções (2026-12-12)

| Achado | Decisão |
| --- | --- |
| CORE-02 / APP-05 — timer aberto em fechamento, crash, suspensão ou restauração | **Cortar + avisar**: a sessão fecha no último sinal de vida do app (heartbeat ou início da suspensão) e um aviso no Feed diz o tempo cortado. Nada de tempo além disso vai ao Jira. |
| APP-01 / CORE-01 — notas abertas na tela × escrita do MCP/Jira | **Recarregar se limpo**: sem edição local pendente, o editor recarrega o conteúdo novo na hora; com edição pendente, não sobrescreve e mostra "mudou fora daqui" com Recarregar / Manter as minhas. |
| CORE-05 / CORE-06 — subtarefas | **Recusar ambos**: subtarefa tem um nível só (subtarefa de subtarefa é recusada em IPC e MCP) e dependência entre pai e filha é recusada. |
| APP-18 — task do Jira apagada na Pamis | **Voltar com aviso**: a importação continua trazendo a issue, e publica aviso no Feed explicando que ela voltou porque segue atribuída. |
| WF-06 — sub-execuções sem teto | **Contar no limite**: `run_workflow` de membro conta no limite de delegações da árvore da run raiz; passou, recusa com erro claro. |
| WF-09 — alcance do token de passo | **Só a própria árvore**: o passo vê só a run dele, as sub-runs e os itens do Feed ligados a elas; integrações são recusadas para token de passo. |
| WF-13 — processo de fundo do passo | **Matar o grupo** de processos do passo ao fim normal, como no cancelamento. |
| Guard de comando destrutivo — pipe para shell | **Pedir permissão** para `… \| sh`/`bash`/`zsh`. |
| CORE-02 — status da task depois do corte | A task sai de `executando` e vai para `proximas` pelo `applyStatusChange`; o aviso no Feed diz isso. |
| CORE-18 — `total_seconds` | **Um só escritor**, por deltas; nunca recalcular das sessões (totais antigos sem sessão ficam). |
| WF-05 — "Sempre permitir" com `*` | Grava a regra também com `*` (curinga do Claude Code). Comando destrutivo continua sem regra. |
| CORE-05 — tasks órfãs já gravadas | **Soltar e avisar**: migração única põe `parent_task_id = NULL` nas órfãs e publica um aviso no Feed com quais. |
| CORE-06 — dependências pai↔filha já gravadas | **Remover e avisar**: migração única remove e publica aviso no Feed com as tasks afetadas. |
| CORE-10 — snapshot sem `MANIFEST.txt` | **Aceitar com confirmação**: a tela avisa que o backup não tem verificação de integridade e só restaura se o usuário confirmar. Com MANIFEST e arquivo divergente, recusa sempre. |
| Captura rápida — texto perdido ao fechar por perda de foco | **Rascunho que sobrevive**: fechar sem capturar guarda o texto e reabrir a captura o traz de volta. Mockup antes do código (protótipo `#janelas`, estado Rascunho; Pamis #1268), aprovado e implementado com o rascunho no `localStorage` da janela. |
| UI-101 — mensagem ao Rodar | **Só navegar**: Rodar que abre a página da execução não mostra "Execução #N … disparada". A mensagem fica só quando a execução entra na fila (não navega). Os testes de UI leem o id da execução pela URL `/workflows/runs/:id`. |
| UI-102 — chip de Estado na aba Execuções | **Fica**: o chip abre a execução ("Abrir execução #N"), como a coluna Última execução; o protótipo passa a mostrá-lo. |
| Recorrência — dados antigos | **Sem migração**: a regra nova vale daqui pra frente; ocorrências já gravadas ficam como estão. |
