# Workflows e times: primeiros passos

Este tutorial monta um workflow de duas etapas, roda com uma tarefa e depois entrega tarefas a um
time de agentes. O que cada peça faz está em [Workflows e times](workflows-e-times.md).

## Antes de começar

A Pamis usa o **Claude Code** já instalado na sua máquina, com o seu login. Abra
**Workflows** (grupo Automação, na barra lateral) e olhe o botão **Claude Code** no topo:

- ponto verde com a versão: tudo pronto;
- "não encontrado": copie o comando de instalação (ou veja **Como instalar**), instale e clique em
  **Procurar de novo**; se ele está num lugar fora do comum, use **Procurar o binário…**;
- "sem login": copie `claude auth login`, rode num terminal e clique em **Verificar de novo** no
  popover do botão **Claude Code**.

Ligue também o [servidor MCP](../integracoes/mcp.md): é por ele que os passos conversam com o app.

## 1. Criar um agente

1. Abra **Agentes e Skills** (grupo Automação, na barra lateral, ou o botão do mesmo nome no topo
   de Workflows) e, na aba **Agentes**, clique em **Novo agente**.
2. Dê um nome ("Revisor") e escreva as instruções dele em Markdown ("Você revisa textos em pt-BR.
   Termine com APROVADO ou REPROVADO.").
3. O salvamento é automático.

Os agentes que você já tem no Claude Code (em `~/.claude`, nos plugins ou na pasta `.claude` dos
seus projetos) aparecem na mesma lista com o selo **Claude Code** e podem ser usados direto.

## 2. Montar o workflow

1. Volte a **Workflows** e, na aba **Workflows**, clique em **Novo workflow**. O editor abre com o nó **Início**.
2. Arraste da paleta um nó **Instrução** e escreva o prompt: `Escreva um parágrafo sobre {{entrada}}`.
3. Arraste o agente **Revisor** para o canvas e escreva: `Revise: {{anterior}}`.
4. Ligue Início → Instrução → Revisor puxando da alça de saída de cada nó.
5. Arraste uma **Condição**, ligue o Revisor nela, escolha **Regra pronta** → "A saída contém o
   texto" e escreva `APROVADO`.
6. Ligue a saída **Sim** a um nó **Fim** (ok). Ligue a saída **Não** de volta à Instrução: a ligação
   vira um laço tracejado "até 3×".

O botão **Problemas** do cabeçalho lista o que impede rodar (por exemplo, uma saída da
Condição sem ligação ou um nó sem agente). Use **Organizar** no canto do canvas para alinhar tudo.

## 3. Rodar

1. Clique em **Rodar**, escreva a entrada ("a revisão semanal") e confirme.
2. A tela da execução mostra cada nó com o estado, o caminho percorrido e o custo. Clique num nó
   para ver o log ao vivo, o prompt que ele recebeu e a saída.
3. Se o laço chegar ao limite, a execução pausa e pergunta: dar mais voltas, seguir pela outra saída
   ou encerrar.

Para rodar com uma tarefa, ligue **Pela task** em **Opções → Gatilho** e use `{{task.nome}}` e
`{{task.notas}}` no prompt. Na tela da tarefa, **Rodar workflow** já leva a tarefa junto.

## 4. Pôr na agenda

Em **Opções → Gatilho**, ligue **Agenda** e escolha Diário, Dias da semana ou Intervalo em horas.
A agenda só roda com o app aberto (na bandeja vale). Hora perdida com o app fechado roda uma vez ao
abrir.

## 5. Montar um time

1. Abra **Times** e clique em **Novo time** (nome, modelo padrão e cor).
2. Na aba **Organograma**, arraste agentes da paleta: o primeiro vira o **líder**; os outros entram
   abaixo dele. Dê a cada membro um **cargo** e uma responsabilidade.
3. Puxe da base de um membro até o topo de outro para mudar quem responde a quem. Marque **Pode
   delegar** em quem distribui trabalho.
4. Para um cargo com mais de uma especialidade, dê **agentes de apoio** ao membro. No painel do
   membro, em **Agentes de apoio**, clique em **Adicionar agente de apoio** (até 8), escolha o
   agente e escreva o **Quando usar**: é o que o membro lê para decidir quem chamar. Exemplo: o
   cargo Dev, com o agente principal Programador e dois apoios:
    - **Revisor**: "Quando terminar uma mudança, para revisar o diff antes de entregar."
    - **Testador**: "Quando a mudança precisar de teste novo ou de rodar os testes."

    O agente principal conduz o passo; os apoios são chamados por ele no mesmo passo, quando o
    trabalho pede. Membro com apoio só chama os agentes da lista. Apoio não é subordinado: o próprio
    membro escolhe o apoio dentro do passo, a chamada não conta como delegação e o custo entra no do
    passo. Subordinado é outro cargo do organograma, que recebe trabalho por delegação, roda com
    sessão própria e conta nos limites de delegação do time.
5. Na aba **Entrada**, adicione os workflows que rodam quando o time recebe uma tarefa, em ordem.
   Use o nó **Membro** nesses workflows para chamar um cargo do time.
6. Em **Configuração**, confira a pasta de trabalho e os limites por execução (profundidade,
   delegações e teto de gasto).

## 6. Entregar tarefas ao time

- Na tarefa: bloco **Time** no painel, ou o campo Time na **Nova tarefa**.
- Na lista: selecione várias e use **Enviar ao time…** na barra de ações.

O time trabalha uma tarefa por vez. A tarefa vai para Executando quando a vez dela chega, para
Aguardando se algo pausa ou falha, e para Próximas quando o time termina. Acompanhe pelas abas
**Fila** e **Tarefas** do time ou pelo selo do time ao lado do nome da tarefa.
