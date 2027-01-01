# MCP (Claude Code e outros clientes)

A Pamis tem um servidor **MCP** (*Model Context Protocol*) embutido. Com ele ligado, um
assistente como o **Claude Code** consegue listar, criar e organizar tarefas, controlar timers,
planejar o dia, conduzir a revisão semanal e ler/escrever notas e cadernos — sempre com o seu app
como fonte de verdade.

O servidor escuta só em `127.0.0.1` (não é acessível pela rede) e exige um token.

## Ligar

1. Em **Configurações → Servidor MCP**, ligue o interruptor. O estado muda para
   **Rodando em 127.0.0.1:&lt;porta&gt;** (porta padrão `39237`). Se a porta estiver ocupada na abertura do app, a Pamis tenta de novo por
   alguns segundos e, se não conseguir, avisa no Feed qual porta está em uso.
2. Copie o **Comando para registrar no Claude Code** com o botão ao lado.
3. Rode o comando no terminal. Ele tem esta forma:

    ```bash
    claude mcp add pamis --scope user --env ELECTRON_RUN_AS_NODE=1 -- "<executável>" "<pasta de dados>/mcp-bridge.js"
    ```

4. Abra uma sessão nova do Claude Code e peça, por exemplo, "o que tenho no inbox da Pamis?".

!!! note "Regenerar o token"
    **Regenerar token** invalida o atual. A ponte registrada pelo comando lê o token a cada chamada
    e continua funcionando; só param os clientes configurados à mão por HTTP com o token antigo.

!!! tip "Mais rápido"
    Quando o Claude Code ainda não tem o `pamis`, o cartão **Ferramentas recomendadas**, na tarefa e no
    projeto, mostra um aviso com o botão **Instalar**. Ele liga o servidor e faz o registro por você.

### Por que esse comando

- **`--scope user`** registra o servidor para todos os projetos. No escopo padrão (`local`) ele
  valeria só no diretório onde o comando rodou.
- **Ponte stdio.** Quem sobe a ponte (`mcp-bridge.js`) é o próprio Claude Code. Se o app estiver
  fechado, a ponte o abre na bandeja, sem janela, e espera o servidor responder (a primeira
  chamada leva 1–3 s a mais). A ponte é recopiada para a pasta de dados a cada inicialização, então
  o caminho registrado sobrevive a atualizações do app.
- O nome registrado é `pamis`, e as tools aparecem como `mcp__pamis__*`.

### Migrar do nome antigo

O servidor já se chamou `crafytask` e, antes, `ticktask`. Se o Claude Code ainda usa um desses
nomes, **Configurações → Servidor MCP** mostra o aviso **O Claude Code ainda usa o nome antigo**
com o botão **Migrar para pamis**. Ele registra `pamis` com a mesma ponte, a mesma porta e o mesmo
token e remove o registro antigo. Abra uma sessão nova do Claude Code depois.

Se a migração falhar, faça à mão no terminal e registre de novo com o comando da tela:

```bash
claude mcp remove crafytask --scope user
```

Em outros clientes MCP (Claude Desktop, Cursor etc.), troque o nome na configuração de cada um.
Os workflows da Pamis não dependem desse registro: agentes salvos com `mcp__crafytask` passam a
usar `mcp__pamis` sozinhos.

### Alternativa: HTTP direto

Clientes que preferirem falar HTTP podem registrar assim:

```bash
claude mcp add pamis --scope user --transport http http://127.0.0.1:<porta>/mcp --header "Authorization: Bearer <token>"
```

Nesse modo o app **precisa** estar aberto quando a sessão do cliente começa.

## Modo código

No modo código o assistente recebe só duas ferramentas: `api_search`, que mostra a assinatura das
demais, e `execute`, que roda um script JavaScript chamando as ferramentas da Pamis como
`pamis.<nome>`. Um pedido que no modo normal seria uma sequência de chamadas (ler a tarefa, abrir a
sessão, gravar o checkpoint) vira um script só, e só o resultado volta ao assistente.

Vale a pena quando o contexto da sessão pesa: a lista de ferramentas some do contexto, e trabalhos
com muitos passos gastam menos. Para uso leve, o modo normal basta.

### Ligar

1. Em **Configurações → Servidor MCP**, ligue **Modo código**.
2. Abra uma sessão nova do Claude Code. Não precisa reiniciar a Pamis nem registrar de novo.

Para voltar, desligue o Switch e abra outra sessão. A sessão que já está aberta continua no modo em
que começou: a troca vale na próxima sessão do cliente.

### Permissões

O modo código tem dois modos de permissão, em `codeModePermission` no mesmo `mcp-config.json`:

- **`perguntar`** (padrão): `execute` só lê (buscar, abrir tarefa, ler notas, ver o Feed…) e uma
  terceira ferramenta, `execute_write`, faz tudo, inclusive criar, alterar e apagar. Libere
  `mcp__pamis__execute` uma vez no Claude Code e deixe `mcp__pamis__execute_write` pedindo
  aprovação: toda gravação na Pamis passa por você. Se um script de `execute` tentar gravar, ele
  para com um erro pedindo `execute_write`.
- **`automatico`**: só existe `execute`, que lê e grava sem pedir aprovação a cada chamada.

Escolha em **Configurações → Servidor MCP**, na linha **Mudanças feitas pelo assistente** (aparece
com o Modo código ligado): **Pedir aprovação** é `perguntar`, **Automático** é `automatico`. Vale
na próxima sessão do cliente. A ferramenta `api_search` mostra se cada função é de leitura ou de
escrita.

!!! warning "Permissões do Claude Code"
    No modo código, permissões salvas como `mcp__pamis__get_task` deixam de casar. As confirmações
    da Pamis continuam nos dois modos: excluir e as outras operações com prévia sempre param o
    script, e a confirmação é outra execução. No `automatico`, porém, quem repete a chamada com o
    token é o assistente, sem passar por você: apagar não pede permissão. As travas de pasta do
    sistema e de comandos git destrutivos valem nos dois modos.

Os workflows da Pamis não usam o modo código: os passos continuam com as ferramentas de sempre.

### HTTP direto

Quem registra por HTTP escolhe o modo pela URL, sem olhar o `codeMode`:

```bash
claude mcp add pamis --scope user --transport http http://127.0.0.1:<porta>/mcp/code --header "Authorization: Bearer <token>"
```

## O que o assistente pode fazer

São 54 ferramentas. Além de `server_info` (confirma que o app está respondendo), as principais se
agrupam em: tarefas (`search_tasks`, `get_task`, `create_task`, `update_task`,
`bulk_update_tasks`, `delete_tasks`, `task_graph`), organização (`organize_overview`, `list_structure`,
`manage_structure`), tempo (`timer`, `time_report`), notas e desenho (`read_notes`, `write_notes`,
`read_drawing`), planejamento (`agenda`, `plan_day`, `weekly_review`), cadernos
(`list_notebooks`, `search_pages`, `read_page`, `create_page`, `write_page`, `delete_page`) e
memória (`project_memory`). Lista completa em [Ferramentas MCP](../comandos/ferramentas-mcp.md).

## Contexto automático da tarefa

O Claude Code pode receber da Pamis, sozinho, o contexto da tarefa em andamento:

- ao abrir uma conversa numa pasta de projeto, a lista do que está em **executando** ali;
- ao retomar ou compactar a conversa, o resumo da tarefa: o que falta, decisões e arquivos;
- ao chamar um subagente, um resumo curto com objetivo, decisões, arquivos e os achados dos outros
  agentes da mesma tarefa pai;
- ao abrir a conversa, os fatos fixados na Memória; ao ler ou editar um arquivo, os fatos que falam dele.

Cada fato chega uma vez por conversa. Só vão os que você escreveu ou aceitou e os comprovados: o que um agente
gravou sem prova fica na tela Memória até você confirmar. Se um arquivo citado mudou, o fato vem com a marca "a conferir".

Nenhum status, timer ou histórico muda: a Pamis só conta quantas vezes cada fato foi entregue. Se a Pamis estiver fechada ou o servidor MCP
desligado, nada aparece e o Claude Code segue normal; a Pamis não é aberta por isso.

Para ligar, use o botão **Contexto automático** em **Configurações → Servidor MCP** e abra uma sessão
nova do Claude Code; para desligar, o mesmo botão. Quem prefere editar o arquivo à mão acha o trecho em
[Hooks do Claude Code](../mcp-server.md#hooks-do-claude-code).

## Confirmação de operações perigosas

Excluir tarefas ou páginas, remover/mesclar estrutura, substituir uma nota não vazia e operações
em massa acima do limite (padrão: 5 itens) passam por **duas fases**: a primeira chamada devolve
uma prévia do que será afetado e um `confirm_token`; o assistente mostra a prévia e só executa ao
repetir a chamada com o token (válido por 5 minutos, uso único, só para aquela operação exata).

## Limites

- O servidor só responde com o app aberto (a ponte stdio abre o app quando precisa). Fechar a
  janela não encerra o app: ele fica na bandeja e o servidor continua de pé.
- `search_tasks` não devolve subtarefas — use `get_task` para o detalhe.
- `write_notes` converte um subconjunto de Markdown: menções `@`, tabelas e imagens do editor não
  sobrevivem à conversão. Prefira `mode=append`.
- Excluir uma tarefa pai apaga as subtarefas, sem volta depois de confirmado.
- `read_drawing` serve o PNG gerado no último salvamento feito no app.
- Modo código: um script roda por até 120 s (até 600 s com `timeout_seconds`), com até 50 chamadas
  de ferramenta, sem rede, arquivos nem timers.

Detalhes técnicos (ponte, transporte, guard de confirmação) em
[Servidor MCP](../mcp-server.md).
