# Ferramentas MCP

Com o [servidor MCP](../integracoes/mcp.md) ligado, um assistente de IA pode chamar estas
ferramentas. Você não precisa saber os nomes: basta pedir em linguagem natural ("planeje meu dia
com as tarefas urgentes", "registre 30 minutos na tarefa X", "resuma a página de reunião de ontem").
A lista ajuda a saber o que é possível.

Ferramentas marcadas com **confirmação** devolvem primeiro uma prévia e só executam quando o
assistente repete a chamada com o `confirm_token` — ele deve mostrar a prévia para você antes.

!!! note "Modo código"
    Com o [modo código](../integracoes/mcp.md#modo-codigo) ligado, o assistente vê só
    `api_search` e `execute`, e cada ferramenta desta página vira `pamis.<nome>` dentro do script
    (`await pamis.get_task({ id: 12 })`), com os mesmos argumentos e a mesma confirmação.

## Modo código

| Ferramenta | O que faz |
| --- | --- |
| `api_search` | mostra a assinatura das ferramentas: sem argumentos, o índice; `names`, as pedidas; `query`, busca por palavra |
| `execute` | roda um script JavaScript que chama as ferramentas como `pamis.<nome>` e devolve só o resultado; até 120 s e 50 chamadas; confirmação sempre em outra execução |

## Tarefas

| Ferramenta | O que faz |
| --- | --- |
| `search_tasks` | lista tarefas com filtros (status, categoria, energia, projeto, contexto, busca, datas); não inclui subtarefas |
| `get_task` | detalhe completo: campos, notas em Markdown, subtarefas, dependências, registros de tempo |
| `parallel_guide` | como trabalhar em paralelo no mesmo repositório: worktree, subagentes, integração, conflito e limpeza |
| `task_capsule` | resumo de até 6.000 caracteres para retomar uma tarefa já lida (depois de compactar a conversa ou num subagente); diz o que reler se as notas mudaram |
| `task_findings` | achados compartilhados: o que os agentes de uma mesma tarefa pai descobriram no código, com arquivos e situação (comprovado, conferido, não conferido, conferir de novo); grava, lista, abre e confirma |
| `task_graph` | o que já foi feito perto disto: tarefas ligadas a uma tarefa, páginas de caderno que citam uma tarefa, um projeto ou outra página (e as que eles citam), caminho entre duas tarefas, e quem mexeu num arquivo, com os achados e os fatos da memória sobre ele; inclui as finalizadas |
| `project_memory` | memória do projeto: grava, busca, abre, avalia (útil, velha ou errada), completa os sinônimos e remove fatos curtos que valem para todas as tarefas de um projeto, que você lê e corrige na tela Memória. Ao concluir uma tarefa, a Pamis também sugere até 3 fatos, que só entram se você aceitar |
| `create_task` | cria uma tarefa; projeto/contexto por nome ou id, tags criadas se não existirem; aceita horários e link externo |
| `update_task` | altera campos; `tags`/`contexts` substituem a lista inteira; `parent_task_id` troca a tarefa pai (`null` solta) |
| `bulk_update_tasks` | altera status/projeto/arquivamento de várias tarefas — **confirmação** acima de 5 itens |
| `delete_tasks` | exclui tarefas e subtarefas — sempre com **confirmação** |

## Organização

| Ferramenta | O que faz |
| --- | --- |
| `organize_overview` | retrato GTD: inbox, sem projeto, atrasadas, bloqueadas, someday, métricas |
| `list_structure` | projetos, contextos, tags (com uso), áreas e metas |
| `manage_structure` | cria/atualiza/remove projeto, contexto, tag, área ou meta — remover e mesclar tag com **confirmação** |

## Tempo

| Ferramenta | O que faz |
| --- | --- |
| `timer` | inicia, para, consulta ou lança tempo manual numa tarefa |
| `time_report` | tempo gasto: geral, semanal, por tarefa ou registros de uma tarefa |

## Notas e desenho

| Ferramenta | O que faz |
| --- | --- |
| `read_notes` | notas de uma tarefa em Markdown |
| `write_notes` | grava Markdown nas notas; `mode=append` (recomendado) ou `mode=replace` — substituir nota não vazia pede **confirmação** |
| `read_drawing` | desenho da tarefa como PNG, com resumo dos elementos e textos |

## Planejamento

| Ferramenta | O que faz |
| --- | --- |
| `agenda` | tarefas agendadas e blocos de tempo de um dia, semana ou mês |
| `plan_day` | agenda tarefas numa data, ordena o dia, cria/remove blocos de tempo — **confirmação** acima de 5 itens |
| `weekly_review` | lê revisões anteriores e indicadores de saúde, ou registra uma revisão nova |

## Cadernos

| Ferramenta | O que faz |
| --- | --- |
| `list_notebooks` | cadernos, seções e páginas em árvore |
| `search_pages` | busca páginas pelo título e pelo texto (até 30 resultados, com trecho) |
| `read_page` | página em Markdown, com o PNG do desenho quando existe |
| `create_page` | cria página numa seção, opcionalmente como subpágina e já com Markdown |
| `write_page` | grava Markdown numa página — substituir conteúdo pede **confirmação** |
| `delete_page` | apaga a página e as subpáginas — sempre com **confirmação** |

## Workflows e times

Guia do recurso em [Workflows e times](../guias/workflows-e-times.md).

| Ferramenta | O que faz |
| --- | --- |
| `run_workflow` | põe um workflow na fila (com tarefa e entrada opcionais) e devolve o `run_id` na hora |
| `workflow_runs` | lista, detalha, cancela e retoma execuções (resposta à pausa do laço) |
| `project_delivery` | entrega um projeto a um time ou workflow, tarefa por tarefa: prévia, começar, acompanhar, pausar, retomar e encerrar — pasta com acesso total pede **confirmação** |
| `team_queue` | mostra a fila de um time, tira o que espera a vez (**confirmação**) e manda a tarefa de novo |
| `workflow_packages` | exporta e importa pacotes de time, workflow, agente ou skill; importar pede **confirmação** |
| `list_workflows` | catálogo: times, membros, agentes, skills, workflows (com erros do grafo) e o que está instalado no Claude Code |
| `workflow_guide` | como montar o grafo de `write_workflow`: nós, ligações, condição, laço, variáveis, agenda |
| `write_workflow` | cria ou altera um workflow (dados, grafo, agenda, "Pela task"); grafo inválido não é gravado |
| `manage_agents` | lê, cria, altera e apaga agentes e skills — apagar com **confirmação** |
| `manage_teams` | times, membros (chefe, líder, agente do Claude Code) e workflows de entrada — apagar com **confirmação** |
| `my_team`, `delegate_to_member` | só dentro de um passo de workflow: quem o membro é no time e a delegação a um subordinado direto |

Dentro de um passo de workflow, as ferramentas de escrita do catálogo (`write_workflow`,
`manage_agents`, `manage_teams`) não aparecem. Detalhes em
[Servidor MCP](../mcp-server.md#token-do-passo-e-limites-da-delegacao).

## Feed

| Ferramenta | O que faz |
| --- | --- |
| `feed` | publica no Feed um aviso ou uma pergunta (Confirmar/Negar ou texto), lista e filtra, conta não lidos e perguntas aguardando, marca como lido ou não lido (todos de uma vez com **confirmação** acima de 5 itens), lê um item, espera a resposta com tempo limite e responde quando você pedir |
| `notify` | aviso rápido no Feed, com a notificação do sistema |

Um passo de workflow publica e lê o Feed, mas não responde pergunta nem aprova permissão: a
decisão é sua.

## Diagnóstico

| Ferramenta | O que faz |
| --- | --- |
| `server_info` | confirma que o app está aberto e respondendo (responde `app: 'Pamis'`) |

Referência técnica completa, com parâmetros e limitações: [Servidor MCP](../mcp-server.md).
