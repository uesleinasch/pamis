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

A chave em **Configurações → Servidor MCP** ainda não existe. Por enquanto:

1. Feche as sessões do Claude Code que usam a Pamis.
2. Abra o `mcp-config.json` da pasta de dados da Pamis (`~/.config/pamis/`, ou
   `~/.config/ticktask/` se você veio do TickTask/CrafyTask) e acrescente `"codeMode": true`:

    ```json
    { "enabled": true, "port": 39237, "token": "…", "bulkThreshold": 5, "codeMode": true }
    ```

3. Abra uma sessão nova do Claude Code. Não precisa reiniciar a Pamis nem registrar de novo.

Para voltar, troque para `false` (ou apague a chave) e abra outra sessão. A sessão que já está
aberta continua no modo em que começou.

!!! warning "Permissões do Claude Code"
    No modo código o Claude Code vê `mcp__pamis__api_search` e `mcp__pamis__execute`. Permissões
    salvas como `mcp__pamis__get_task` deixam de casar, e aprovar `execute` aprova qualquer
    ferramenta que o script chame. As confirmações da Pamis continuam: excluir e as outras
    operações com prévia sempre param o script, e a confirmação é outra execução, depois de você
    ver a prévia.

Os workflows da Pamis não usam o modo código: os passos continuam com as ferramentas de sempre.

### HTTP direto

Quem registra por HTTP escolhe o modo pela URL, sem olhar o `codeMode`:

```bash
claude mcp add pamis --scope user --transport http http://127.0.0.1:<porta>/mcp/code --header "Authorization: Bearer <token>"
```

## O que o assistente pode fazer

São 24 ferramentas. Além de `server_info` (confirma que o app está respondendo), elas se agrupam
em: tarefas (`search_tasks`, `get_task`, `create_task`, `update_task`,
`bulk_update_tasks`, `delete_tasks`), organização (`organize_overview`, `list_structure`,
`manage_structure`), tempo (`timer`, `time_report`), notas e desenho (`read_notes`, `write_notes`,
`read_drawing`), planejamento (`agenda`, `plan_day`, `weekly_review`) e cadernos
(`list_notebooks`, `search_pages`, `read_page`, `create_page`, `write_page`, `delete_page`). Lista
completa em [Ferramentas MCP](../comandos/ferramentas-mcp.md).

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
