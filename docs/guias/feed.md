# Feed

O Feed junta tudo o que a Pamis quer contar ou perguntar a você: execuções de workflow que
terminaram, falharam ou pausaram, perguntas dos times, prazos, erros de sincronização, avisos do
Claude Code pelo MCP e eventos do sistema.

## O sino

O sino fica no topo da janela, ao lado do botão **Nova tarefa**. O número mostra quantos itens
você ainda não leu. Quando há uma pergunta esperando sua resposta, o número muda para a cor de
aviso. Passe o mouse para ver as duas contas.

## O painel

Clique no sino para abrir o painel à direita. No alto, escolha o que ver:

- **Todos**: as perguntas que esperam você ficam no topo; o resto vem agrupado por dia.
- **Não lidos**: só o que você ainda não leu.
- **Precisam de você**: só as perguntas esperando resposta.

Clique num item para marcá-lo como lido e ir ao que o gerou (a execução, a tarefa, o time). O botão
de envelope em cada item marca como lido ou não lido, a lixeira logo abaixo apaga o item, e o
botão de visto duplo no alto marca todos como lidos. Itens lidos e respondidos somem depois de 30 dias; não lidos e perguntas esperando
ficam. **Abrir o Feed**, no rodapé do painel, leva à tela do Feed com o filtro da aba.

## A tela do Feed

Abra pelo item **Feed** no rodapé da barra lateral (o número ali conta as perguntas esperando você)
ou por **Abrir o Feed** no painel.

- Busque no título, no texto e no contexto, e filtre por **Origem** e por **Status** (não lido,
  lido, aguardando resposta, respondida, expirada).
- Quando há perguntas esperando, um aviso no alto oferece **Mostrar só elas**.
- Os itens vêm agrupados por dia, 100 por página. Marque várias linhas para **Marcar como lidos**,
  **Marcar como não lidos** ou **Apagar** de uma vez.
- Clique num item para ver o detalhe: o texto inteiro, a resposta (quando é pergunta) e o contexto
  (workflow, execução, passo, time, membro e tarefa), com links para cada um. O detalhe abre num
  painel à direita e só quando você clica (ou chega por um link "Abrir no Feed").

## Apagar

Apague um item pela lixeira no painel do sino, pelo botão **Apagar** do detalhe ou, na tela, marcando
várias linhas. A Pamis pede confirmação, e o item some de vez: não há lixeira para desfazer.

Uma pergunta que uma execução de workflow está esperando não pode ser apagada: responda ou cancele a
execução antes. Num lote, essas perguntas ficam e a Pamis avisa quantas sobraram. Uma pergunta feita
pelo MCP, sem execução, pode ser apagada.

## Responder

As perguntas se respondem ali mesmo:

- **Confirmar ou negar**: um clique em Confirmar ou Negar.
- **Texto**: escreva a resposta e clique em Responder (ou `Ctrl+Enter`).
- **Permissão de ferramenta**: veja a ferramenta e o que ela quer fazer, e clique em Permitir ou
  Negar. Marque **Sempre permitir … neste workflow** para não ser perguntado de novo por essa regra
  (a regra vale para todos os passos do workflow, inclusive os membros delegados).

Depois de respondida, a pergunta mostra o que você respondeu e a que horas, e a execução que
esperava segue sozinha. No log do passo, na tela da execução, ficam a hora da pergunta, a sua
resposta e se o passo seguiu ou retomou pela sessão do Claude Code (`--resume`).

## Configurar o Feed

Abra **Configurações → Feed** (ou pelo botão **Configurar o Feed**, no alto do painel).

- **Notificação do sistema por origem**: escolha quais origens (Workflow, Time, Prazo, Integrações,
  MCP e Sistema) também mostram a notificação do sistema. Todas vêm ligadas. Desligar uma origem
  só cala a notificação: o item continua no Feed, e as perguntas continuam esperando você.
- **Guardar no Feed**: itens lidos e respondidos somem depois de 30 dias. Não lidos e perguntas
  esperando resposta ficam até você agir, mesmo com o app fechado.
- Quais avisos de prazo existem (véspera, no dia, 15 minutos antes e na hora) se escolhe em
  **Fluxo de trabalho**; o botão **Abrir Fluxo de trabalho** leva até lá.
