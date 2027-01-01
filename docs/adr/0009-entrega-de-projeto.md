# ADR 0009 — Entrega de projeto a um time ou workflow

- Status: aceito
- Data: 2026-12-31

## Contexto

Só uma tarefa podia ser entregue a um time ou rodar num workflow. Para um time entregar um projeto
de ponta a ponta, o usuário tinha de entregar tarefa por tarefa e acompanhar cada uma. O pedido é
passar o projeto inteiro e deixar a Pamis conduzir.

O caminho por tarefa já resolve histórico, worktree, pasta, modelo, tetos e fila do time. Uma
execução "de projeto", sem tarefa, teria de refazer tudo isso.

## Decisões

1. **A entrega é um recurso próprio, acima das execuções.** Ela guarda o alvo (time ou workflow), o
   estado e as tarefas já tentadas (`project_deliveries`, `project_delivery_tasks`). Cada tarefa
   roda pelo caminho que já existe: recebimento do time ou execução do workflow com a tarefa.
   Nenhuma execução roda sem tarefa.
2. **Uma tarefa por vez, na ordem da sequência.** Só a tarefa da vez entra na fila; a próxima é
   escolhida quando todo o recebimento da anterior termina. Entram as tarefas raiz em Inbox ou
   Próximas, sem bloqueio. Bloqueadas, em Aguardando ou em Executando seguram a entrega em
   Aguardando. Someday, recorrentes, subtarefas, tarefas de outro time e as já tentadas ficam de
   fora.
3. **Uma entrega aberta por projeto**, garantida por índice único parcial no banco.
4. **Planejar antes é uma tarefa.** Sem tarefa que possa entrar, a Pamis cria "Planejar o projeto",
   que só planeja e cria as tarefas; depois a entrega segue com elas.
5. **O contexto do projeto vai no prompt de sistema de cada passo**, com teto de 6.000 caracteres,
   como dado e não como instrução. Os workflows existentes funcionam sem edição.
6. **Falha pausa, não pula.** A entrega para, avisa no Feed e o usuário escolhe Tentar de novo,
   Pular ou Encerrar. Tarefa já entregue não se repete.
7. **Duas travas**: teto de gasto opcional, conferido antes de cada tarefa, e no máximo 50 tarefas
   por entrega. Depois do teto, dá para continuar com um teto novo.
8. **Acesso total liga o Auto mode da execução, e só isso.** Com permissão total, a execução da
   entrega nasce com o Auto mode: ele libera o que fica na pasta da execução e responde Sim às
   perguntas Confirmar. Pasta nova pede confirmação antes de rodar. Comando destrutivo ou edição
   fora da pasta, `git push` forçado, pasta protegida, pergunta de texto, falha e as travas
   continuam parando. Tarefa avulsa entregue a um time não muda.
9. **O status do projeto não muda sozinho.** No fim a entrega fica Concluída e avisa no Feed.
10. **Projeto que deixa de ser Ativo pausa a entrega.** A tarefa da vez termina e nada novo começa.
    Ela não volta sozinha: o usuário muda o status para Ativo e continua. Sem tarefa para entrar nem
    esperar, a entrega conclui em vez de pausar.

## Consequências

- Quem anda a entrega é um ponto só (`advanceDelivery`), idempotente: o runner avisa no fim de cada
  execução e a varredura de minuto repete a chamada. Erro ali vira aviso no Feed.
- O vínculo da execução com a entrega e o Auto mode são gravados na criação da execução, na mesma
  transação da tentativa. Marcar depois abriria uma corrida.
- Time ou workflow com entrega aberta não é apagado. Apagar o projeto encerra a entrega e cancela a
  fila.
- Pelo MCP, a tool `project_delivery` nunca recebe do cliente as pastas confirmadas: elas saem da
  prévia refeita na chamada com o `confirm_token`.
- Entregar em paralelo, mudar o status do projeto no fim e entregar subtarefas uma a uma ficaram de
  fora.
