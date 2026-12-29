# Pamis — Mapa da Interface

Documentação de referência da interface da Pamis (iniciada na v3.8.2, quando o app ainda se
chamava TickTask), escrita para servir de **contexto de design**: cada tela, cada região, cada elemento interativo e o que ele faz.

Este conjunto descreve **o que existe hoje**, não o que deveria existir. É a linha de base sobre a
qual uma refatoração de interface pode ser desenhada sem perder funcionalidade.

## Como ler

| Documento | Conteúdo |
| --- | --- |
| [00-visao-geral.md](00-visao-geral.md) | O produto, o vocabulário GTD, o shell da aplicação, as janelas, as rotas e os padrões que se repetem em toda tela |
| [01-lista-de-tarefas.md](01-lista-de-tarefas.md) | Rota `/` — a tela inicial: abas de status, filtros, ações em massa, quatro modos de visualização |
| [02-detalhe-da-tarefa.md](02-detalhe-da-tarefa.md) | Rota `/task/:id` — a tela mais densa do app: painel de dados, timer herói, editor de notas e desenho |
| [03-plano-do-dia.md](03-plano-do-dia.md) | Rota `/today` — plano de hoje (carga contra a jornada, ordem automática) e horas da semana |
| [04-calendario.md](04-calendario.md) | Rota `/calendar` — grade semanal com blocos de tempo e calendário mensal com drag-and-drop |
| [05-projetos.md](05-projetos.md) | Rotas `/projects` e `/project/:id` |
| [06-horizontes.md](06-horizontes.md) | Rota `/horizons` — as 6 perspectivas GTD (H0–H5), áreas de foco e metas |
| [07-revisao-semanal.md](07-revisao-semanal.md) | Rota `/review` — entrada, fluxo guiado de 10 passos e indicadores de saúde do sistema |
| [08-dashboard.md](08-dashboard.md) | Rota `/dashboard` — métricas, gráficos e heatmap |
| [09-contextos-e-tags.md](09-contextos-e-tags.md) | Rotas `/contexts` e `/tags` — as duas telas de taxonomia |
| [10-arquivadas.md](10-arquivadas.md) | Rota `/archived` — o arquivo morto |
| [11-configuracoes.md](11-configuracoes.md) | Rota `/settings` — barra lateral com Geral, Sobre, Notion, Google e servidor MCP |
| [12-janelas-auxiliares.md](12-janelas-auxiliares.md) | Timer flutuante, captura rápida e ícone de bandeja |
| [13-biblioteca-de-componentes.md](13-biblioteca-de-componentes.md) | Base antd e componentes próprios por pasta: para que serve e onde é usado |
| [14-design-tokens.md](14-design-tokens.md) | Onde cada token mora em `theme/` (paleta, cores semânticas, tema, densidade, fontes) |
| [15-inconsistencias.md](15-inconsistencias.md) | Divergências do legado e onde cada uma foi resolvida; o que ainda está aberto |
| [16-terminal.md](16-terminal.md) | Terminal embutido por task: painel no rodapé, grupos e divisão, atalho e ciclo de vida das sessões |
| [17-cadernos.md](17-cadernos.md) | Rota `/notebooks` — Caderno → Seção → Página, com as abas Notas e Desenho da task |
| [18-workflows.md](18-workflows.md) | Rotas `/workflows`, `/workflows/:id`, `/workflows/runs/:id`, `/catalog`, `/catalog/agents/:id` e `/catalog/skills/:id` — central (workflows, execuções), página Agentes e Skills, editor em canvas, agenda, execução ao vivo e estado do Claude Code |
| [19-times.md](19-times.md) | Rotas `/teams` e `/teams/:id` — lista de times e tela do time: organograma, tarefas, entrada, fila e configuração |
| [20-feed.md](20-feed.md) | Sino do Feed no header, o painel e a tela `/feed`: filtros, tabela por dia, lote, detalhe e a peça de resposta |
| [21-memoria.md](21-memoria.md) | Rota `/memory` — fatos que os agentes precisam saber (filtros, detalhe, formulário, fato parecido) e a fila Para revisar |
| [22-grafo.md](22-grafo.md) | Rota `/graph` — relações entre projetos, tarefas, fatos, páginas e arquivos: níveis, filtros, nó escolhido, caminho e lista |

## Convenções destes documentos

- **Rota** é sempre o caminho do `HashRouter` (`#/task/42`).
- **Elemento** descreve algo que o usuário vê ou toca; entre parênteses vem o componente React que o
  produz, quando ajuda a localizar.
- Tokens e componentes do antd aparecem quando o valor concreto importa para o desenho (largura
  fixa, quebra de linha, cor semântica). Onde cada token mora está em
  [14-design-tokens.md](14-design-tokens.md).
- Chaves de `localStorage` estão citadas porque definem o que a interface "lembra" entre sessões —
  qualquer redesenho precisa decidir se mantém, migra ou descarta cada uma.

## Documentação técnica relacionada

- [`../mcp-server.md`](../mcp-server.md) — servidor MCP embutido (ferramentas, limitações)
- [ADR 0003](../adr/0003-workflows-runner.md) — como o runner dos workflows chama o Claude Code
  (binário, pasta da execução, agentes, agenda)
- [ADR 0006](../adr/0006-pacotes.md) — formato dos pacotes de exportar e importar
- [ADR 0007](../adr/0007-modo-de-trabalho.md) — modo de trabalho, versão exata do modelo e worktree
- [`CLAUDE.md`](https://github.com/uesleinasch/pamis/blob/production/CLAUDE.md) — comandos, fluxo de git e release e o mapa
  das regras por área (`.claude/rules/`)
  (resumo em [Arquitetura](../desenvolvimento/arquitetura.md))
- [`ui-ux/TickTask - Design System & Guia de Estilo.md`](https://github.com/uesleinasch/pamis/blob/production/ui-ux/TickTask%20-%20Design%20System%20%26%20Guia%20de%20Estilo.md) —
  guia de estilo original, de antes do antd; a direção atual está em [docs/design](../design/index.md)
