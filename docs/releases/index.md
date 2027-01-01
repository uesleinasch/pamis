# Releases

Cada versão da Pamis tem uma página aqui, com data, destaques, novidades, correções e notas de
atualização. O mesmo texto é usado como descrição da
[GitHub Release](https://github.com/uesleinasch/pamis/releases), onde ficam também os
instaladores (`.deb` e AppImage) e a lista de commits da versão.

| Versão | Data | Resumo |
| --- | --- | --- |
| [v4.10.0](v4.10.0.md) | 01/01/2027 | entrega de projeto a um time ou workflow; modelo obrigatório no time; tempo de cada passo na execução; comandos liberados com `*`; fila do time e pacotes pelo MCP |
| [v4.9.0](v4.9.0.md) | 30/12/2026 | ferramentas recomendadas ao agente no projeto e na tarefa; Portal no modo de trabalho; desenho do Excalidraw na aba Arquivos; subtarefa herda projeto e contextos; vínculos do Notion preservados |
| [v4.8.0](v4.8.0.md) | 29/12/2026 | tela Memória, com sugestões para revisar ao concluir a tarefa; fatos entregues ao agente na hora certa; tela Grafo com tarefas, fatos, páginas e arquivos |
| [v4.7.0](v4.7.0.md) | 29/12/2026 | modo de trabalho do projeto e da tarefa; trabalho paralelo com worktree; Contexto automático no Claude Code; achados entre agentes, memória do projeto e grafo das tarefas pelo MCP; histórico com decisões e arquivos |
| [v4.6.0](v4.6.0.md) | 24/12/2026 | notas no Google Drive (tarefa, página e caderno); exportar e importar times, workflows, agentes e skills; terminal com tamanho da fonte, atalhos no cabeçalho e ícones de Nerd Fonts; número do projeto |
| [v4.5.0](v4.5.0.md) | 15/12/2026 | sequência de execução das tarefas do projeto e das subtarefas, que define a próxima ação, também pelo MCP; trocar a tarefa pai de uma subtarefa pela tela e pelo MCP |
| [v4.4.0](v4.4.0.md) | 13/12/2026 | auto mode na execução: aprova permissões e confirmações de um workflow em andamento (destrutivo e texto esperam), também pelo MCP; "Usado em" do agente conta o nó Membro |
| [v4.3.0](v4.3.0.md) | 13/12/2026 | estabilidade: mais de 60 defeitos corrigidos (notas sem perda, tempo certo, guard de comandos, app que sempre abre, backup conferido), rascunho da captura rápida, modo código do MCP |
| [v4.2.1](v4.2.1.md) | 12/12/2026 | correção: o cliente MCP volta a conectar (a ponte stdio fechava ao iniciar na v4.2.0) |
| [v4.2.0](v4.2.0.md) | 11/12/2026 | Feed (sino, tela, respostas, notificação por origem), nó Pergunta, pedido de permissão e modo iterativo nos workflows, abas Git e Arquivos na tarefa, página Agentes e Skills, contexto da task no MCP |
| [v4.1.0](v4.1.0.md) | 09/12/2026 | agentes de apoio do membro do time: até 8 por membro com "Quando usar", subagentes nativos do Claude Code, lista fechada, chamada visível na execução, MCP |
| [v4.0.1](v4.0.1.md) | 08/12/2026 | correções: confirmação ao trocar a pasta de tarefa com execução de acesso total na fila, "Sair sem salvar?" com mudança externa, minimapa da execução por forma, .deb com a dependência do ALSA |
| [v4.0.0](v4.0.0.md) | 07/12/2026 | CrafyTask agora é Pamis: marca nova, servidor MCP `pamis` com migração do registro, pacote `pamis` que substitui o `ticktask`, site e repositório novos |
| [v3.24.0](v3.24.0.md) | 06/12/2026 | Workflows e Times: grafos de passos do Claude Code, times com organograma, fila e delegação, agenda, MCP |
| [v3.23.0](v3.23.0.md) | 03/12/2026 | importação do Jira por consulta JQL, para projetos sem board |
| [v3.22.0](v3.22.0.md) | 03/12/2026 | timer só em executando, tela acompanha o MCP, subtarefa mostra a tarefa pai |
| [v3.21.0](v3.21.0.md) | 26/11/2026 | ditado por voz com o Handy: instalar, atualizar com assinatura conferida, atalho próprio, texto no campo em foco |
| [v3.20.1](v3.20.1.md) | 23/11/2026 | marcos: botão para editar e excluir, texto que vazava do card |
| [v3.20.0](v3.20.0.md) | 23/11/2026 | marcos do projeto, concluir metas, Kanban com arrastar e rolagem, histórico em texto rico |
| [v3.19.0](v3.19.0.md) | 21/11/2026 | conectar com Google num clique, permissões de agenda e Drive, projetos ligados a metas, timer para ao finalizar |
| [v3.18.0](v3.18.0.md) | 20/11/2026 | servidor MCP: histórico da task, sessão de trabalho pela pasta, briefing, notas sem perda e por seção, busca geral, prompts, notificação; aba Histórico na task |
| [v3.17.0](v3.17.0.md) | 20/11/2026 | interface nova sobre o Ant Design, tema claro e escuro, plano do dia, calendário com time blocking, revisão semanal guiada, dashboard novo, preferências de fluxo de trabalho |
| [v3.16.0](v3.16.0.md) | 17/11/2026 | terminal em grupos no estilo do VS Code, diretório de trabalho no projeto, modo lista nos projetos, MCP como `crafytask` |
| [v3.15.0](v3.15.0.md) | 16/11/2026 | primeira versão como CrafyTask: rebrand visual, repositório novo, só Linux, site de documentação |

As versões v3.15.0 a v3.24.0 foram publicadas com o nome CrafyTask; a v4.0.0 é a primeira como
Pamis. Versões anteriores foram publicadas com o nome TickTask, em outro repositório.

## Como instalar uma versão

Baixe o `.deb` ou o AppImage na página da release e siga o guia de [Instalação](../instalacao.md).
