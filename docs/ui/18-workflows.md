# Workflows — rotas `/workflows`, `/workflows/:id`, `/workflows/runs/:id`, `/catalog`, `/catalog/agents/:id` e `/catalog/skills/:id`

Central dos workflows de agentes do Claude Code (`pages/WorkflowsPage.tsx`, componentes em
`components/workflow/`) e a página Agentes e Skills (`pages/CatalogPage.tsx`). Regras de desenho no
guia §8 "Workflows e Times"; protótipo `#workflows` e `#catalogo`.

## Topo

- **Time** (`Select`, ícone `UsersRound`): "Todos os times", "Global" (workflows sem time) e cada
  time, com o ponto de cor (`TeamLabel`). Com um time escolhido, a lista mostra os dele, os ligados a ele e os globais
  (`filterWorkflows` em `workflowCentral.ts`). `?team=<id>` na URL abre a central já filtrada ("Ver
  workflows do time" na tela de Times). Ao lado, o botão **Times** abre `/teams` e o botão
  **Agentes e Skills** (`Bot`, só ícone abaixo de `md`) abre `/catalog` com o mesmo time
  (`?team=<id>` ou `?team=global`, `teamFilterQuery`).
- **Projeto**: aparece só quando algum workflow tem projeto (`workflows.project_id`).
- **Claude Code** (`ClaudeStatusButton`): ponto de estado + versão e validade do login. O clique abre
  um popover com binário, versão, login e MCP (o endereço, `127.0.0.1:<porta>`, ou "desligado"), e
  "Verificar de novo" (relê `claude:status`). O estado
  é lido uma vez ao abrir a tela.
- **Alerta** (`ClaudeStatusAlert`), só quando impede ou vai impedir:
  - não encontrado: o comando de instalação para copiar, "Como instalar" (documentação do Claude
    Code), "Procurar o binário…" (escolher o arquivo; vale enquanto for executável e responder
    `--version` como Claude Code, salvo em `app_prefs`) e "Procurar de novo". O app acha o binário
    sozinho nos lugares comuns de instalação (`resolveClaudeBinary`, ADR 0003, ponto 7);
  - sem login: "Copiar comando" (`claude auth login`);
  - login acabando em até 3 dias: "Copiar comando" (`claude setup-token`);
  - MCP desligado: "Ligar o MCP" abre Configurações na seção MCP.

  Sem binário ou sem login, "Rodar" fica desabilitado em toda a tela, com o motivo na dica.

## Abas

Workflows e Execuções. `?tab=runs` na URL abre Execuções; sem o parâmetro, Workflows. Abaixo de
`md` as abas viram um `Select`. A aba Execuções mostra quantas execuções houve em 7 dias e o ponto
ao vivo quando há alguma em andamento.

## Aba Workflows

- Busca por nome e descrição, Cards/Tabela (`ticktask:workflows-view`, padrão Tabela; abaixo de `md`
  só cards), **Importar** (ver "Exportar e importar pacotes") e "Novo workflow", que cria um workflow
  vazio e abre `/workflows/:id`.
- Selo **Entrada do time** (`ArrowDownToLine`) ao lado do nome, na tabela e no card, quando o
  workflow está ligado na entrada de um time; a dica diz a posição, o time e o modo.
- Marca **Compartilhado · de <time dono>** (`SharedMark`, `Share2`, 12px) no workflow que outro time também
  usa: abaixo do nome na tabela e do Time no card. A dica lista os outros times. O filtro Time mostra os
  do time, os ligados a ele e os globais.
- Card: nome (`Typography.Link`, reticências e dica; `Tab` chega nele e `Enter` abre), `⋯`, Gatilho,
  Time (`TeamLabel`) e Última execução, com 7 dias e Rodar no rodapé.
- Tabela: Workflow (nome e descrição com reticências e dica), Gatilho (a partir de `lg`), Time
  (`TeamLabel`, a partir de `xl`), Última
  execução (chip de estado, `#id` e hora; o chip abre `/workflows/runs/:id`), 7 dias (execuções e
  custo, a partir de `xl`), "Rodar" e `⋯`.
- Gatilho: "Tarefa recebida" (`ArrowDownToLine`, quando está na entrada de um time), agenda (`CalendarClock`, "· pausada" quando desligada), "Pela task" (`ListTodo`, com o
  interruptor "Pela task" ligado nas opções, `workflows.by_task`) ou "Manual". Mais de um gatilho mostra `+N` e todos na dica.
- `⋯` (e clique direito no card): Abrir, Rodar…, Duplicar (a cópia nasce com a agenda desligada),
  Pausar/Retomar agenda (só com agenda), Exportar…, Excluir… (confirma; o histórico de execuções sai junto e as
  tasks que usam o workflow ficam sem workflow; com entrega de projeto aberta para o workflow, um
  aviso "Não dá para excluir o workflow …" lista os projetos e nada é excluído).
- Vazio: convite para montar um workflow ou pedir pelo MCP, com Importar e Novo workflow; com filtro,
  "Limpar filtros".

## Agentes e Skills (`/catalog`, `pages/CatalogPage.tsx`)

Página própria no grupo Automação da sidebar (`Bot`). Abas Agentes e Skills (`?tab=skills`; sem o
parâmetro, Agentes), cada uma com o ícone e o contador do que a busca, a origem e o time deixam ver;
abaixo de `md` viram um `Select`. O cabeçalho tem só o seletor de time ("Todos os times", Global ou
um time; um time mostra os dele e os globais), lido de `?team=` ao abrir (`teamFilterFromParam`). O
estado do Claude Code fica na central: a descoberta lê arquivos e não precisa do binário.

Tabelas em `components/workflow/CatalogTables.tsx`; dados de `useAgents`, `useSkills` e
`useClaudeDiscovery` (`claude:discover`: lê `~/.claude`, os plugins e `<pasta>/.claude` dos
projetos `active`/`someday` com pasta de trabalho; regras no ADR 0003, "Agentes e skills da pasta
do projeto").

- **Linhas** (`catalogRows` em `catalog.ts`): os do banco (`agent:list`, `skill:list`) mais os
  achados no Claude Code que ainda não têm registro com `source = 'claude'` e o mesmo
  `external_name`. Os do Claude Code levam `Lock` no lugar do ícone e o selo "Claude Code" na
  Origem, e abrem só para leitura. Os da pasta de um projeto têm "Projeto <nome>" sob o selo
  (`ProjectOrigin`, com reticências e dica), também no cabeçalho do item, cujo aviso de só leitura
  diz que o Claude Code só os acha quando o passo roda na pasta do projeto.
- **Barra**: busca (nome e descrição), origem (Todos, Pamis, Claude Code), "Procurar no Claude
  Code" (relê a descoberta e diz quantos achou; só ícone abaixo de `lg`), **Importar** (só ícone
  abaixo de `lg`) e "Novo agente" / "Nova skill" (só ícone abaixo de `sm`); os três botões quebram de
  linha juntos. Busca e origem valem para as duas abas. Sem nenhum item da
  Pamis, um `Alert` explica e oferece criar.
- **Vazio**: sem filtro, só o `Alert` acima; com filtro, "Nenhum agente com esses filtros." /
  "Nenhuma skill com esses filtros." e "Limpar filtros", que limpa busca, origem e time. O contador
  da aba só aparece depois que a lista carrega, e cada tabela fica num `RegionBoundary` próprio.
  Falha ao ler as skills fica na aba Skills ("Não deu para carregar as skills" com Tentar de novo,
  no lugar da tabela); a aba Agentes segue, com o mesmo aviso no topo.
- **Agentes**: Agente (nome e descrição com reticências e dica), Origem, Modelo ("herda" quando
  vazio), Skills (até duas e `+N`, a partir de `xl`), Usado em ("N workflows · N cargos · N apoios", com a
  lista na dica, o apoio como "apoio de <cargo> (<time>)", a partir de `md`; vem de `agent:usage`) e `⋯` (Editar ou Ver, Exportar…,
  Excluir…; os do Claude Code não têm Excluir…).
- **Skills**: Skill, Origem, Agentes que usam (a partir de `md`) e o mesmo `⋯`.
- **Excluir** (`catalogDelete.tsx`): agente usado em workflow, cargo ou como apoio de um membro, ou skill vinculada a algum
  agente, é recusado num aviso "Não dá para excluir…" com a lista de onde é usado. O main também
  recusa (agente em workflow ou cargo, skill em passo de workflow) e a mensagem dele vira o mesmo
  aviso.

## Aba Execuções (`components/workflow/RunsTab.tsx`)

- Filtros: workflow (os do time escolhido no topo), estado, "Recebidas por time" (só aparece quando
  existe time; cada opção com o ponto de cor do time) e task (as tasks que aparecem nas execuções). Vão ao main em `listWorkflowRuns`
  (`workflow_id`, `status`, `team_id`, `task_id`), não são aplicados no renderer; só o time do topo
  recorta a lista pelos workflows dele. À direita, "Execuções e transcrições ficam 7 dias".
- Tabela, da mais nova para a mais antiga: `#id` e Workflow (abrem `/workflows/runs/:id`; o nome
  corta com reticências e dica), Estado (`RunStateChip`, com ponto ao vivo em Rodando; também abre a
  execução, "Abrir execução #id", como na aba Workflows), Origem (a
  partir de `md`: ícone de `RUN_ORIGINS` e o texto de `runOriginText`, com o time, a `#task` e a
  posição no recebimento, "2/3", quando houver), Início e Duração (a partir de `xl`; a duração conta ao vivo enquanto algo roda; na fila,
  "—") e Custo. Mais de 50 linhas paginam.
- Recarrega nos eventos de execução (`onWorkflowRunEvent` sem `text`) e em `workflows:refresh`.
- Vazio: "Nenhuma execução nos últimos 7 dias."; com filtro, "Nenhuma execução com esses filtros." e
  "Limpar filtros".

## Agente e skill (`pages/AgentPage.tsx`, `pages/SkillPage.tsx`)

Rotas `/catalog/agents/:id` e `/catalog/skills/:id` (`catalogRoute`). As antigas
`/workflows/agents/:id` e `/workflows/skills/:id` redirecionam para elas com a mesma query
(`CatalogRedirect` em `App.tsx`). `:id` é o id do banco (lido com `agent:get` / `skill:get`),
`novo`, ou `claude?name=<nome>` para um item do Claude Code que ainda não tem registro. Peças em `components/workflow/CatalogEditor.tsx`.

- **Cabeçalho**: voltar para a página Agentes e Skills na aba certa (`catalogTabRoute`), ícone, origem, nome (skill em fonte mono, placeholder
  `nome-da-skill`) e descrição ("Quando usar") editáveis no lugar, gravados ao sair do campo; à
  direita, "Salvo / Salvando… / Não salvo" e `⋯` (agente: Duplicar, Exportar… e Excluir…; skill:
  Exportar… e Excluir…; do Claude Code: só Exportar…). No modo novo, "Criar agente" / "Criar skill" grava tudo de uma vez e volta para a aba. Excluir
  também volta para a aba.
- **Instruções / Corpo**: o editor de notas (`TaskNotesEditor`) sem dono de assets (`owner={null}`):
  sem colar nem soltar imagem e sem o item Imagem no menu `/`. O texto é Markdown no banco
  (`agents.instructions`, `agent_skills.body`) e vira o documento do editor e volta por
  `shared/catalogMarkdown.ts`, sobre `notesMarkdown.ts` e `markdownToProsemirror.ts`. Um frontmatter
  no começo do texto fica fora do editor e volta igual ao salvar (o do `SKILL.md` é gerado na
  execução a partir de nome e descrição). Grava 400 ms depois da última tecla.
- **Lateral do agente**: Configuração (Modelo, com "Herdar do workflow" quando vazio e
  o campo de versão exata descrito em "Modelo e versão"; Ferramentas em tags), Skills vinculadas (vincular uma skill do Claude Code cria o registro
  dela; `X` desvincula), Usado em (workflows com nó Agente dele ou nó Membro de um cargo que ele ocupa; o apoio não conta), Usado pelos membros (cargo · time) e Apoio de (os membros que chamam
  o agente como apoio, com link para o organograma e o "quando usar" em até duas linhas, ou "Sem
  “quando usar”" em aviso).
- **Lateral da skill**: Configuração (só a explicação) e Agentes que usam.
- **Do Claude Code**: `Alert` "… · só leitura" com o arquivo de origem, campos desabilitados,
  Instruções/Corpo lidos do arquivo em só leitura (`claude:readItem`) e a seção Arquivo/Pasta com o
  caminho para copiar e **Abrir pasta** (`claude:showItem`, abre o gerenciador de arquivos com o
  arquivo marcado). A Pamis não copia o texto para o banco: o Claude Code lê o arquivo na hora de
  rodar. Os dois canais só aceitam arquivos que a busca do Claude Code acha. O arquivo muda fora do
  app sem aviso, então a tela refaz a busca e relê o arquivo a cada vez que a janela ganha o foco
  (`useWindowFocus`); o texto só é remontado se mudou. Sair e voltar à tela também relê, porque ela
  monta de novo. Item ainda não registrado tem cabeçalho (descrição, modelo) da busca e também se
  atualiza; item já registrado mostra nome, descrição e modelo da linha gravada, e só o corpo vem do
  arquivo.
- **Mudança de fora** (MCP `manage_agents`, outra janela): a cada `workflows:refresh` a tela relê o
  agente ou a skill e compara com a última versão gravada, sem as datas (`useCatalogSync`, sobre
  `useRemoteChanges` e `sameCatalogItem`). Sem edição pendente (campo sendo digitado ou corpo ainda
  não gravado), recarrega sozinha; com edição pendente, para de gravar e mostra acima do cabeçalho o
  aviso "Este agente…" / "Esta skill mudou fora desta tela…", com "Manter as minhas" e "Carregar a
  versão nova". Enquanto o aviso está aberto, sair da tela não grava e, por isso, pergunta "Sair sem
  salvar?" com Ficar e Descartar, pela mesma guarda do editor de workflow (`useLeaveGuard`, ver
  abaixo). Item excluído por fora leva a
  "Agente não encontrado" / "Skill não encontrada". Falha ao ler o arquivo do Claude Code mostra
  `LoadErrorAlert` com Tentar de novo.
- Abaixo de `lg`, a lateral desce para baixo do editor.

Na Configuração, o campo **Time** (`TeamSelect`: Global ou um time, com o ponto de cor) grava
`team_id` na hora; só leitura nos do Claude Code. As tabelas de Agentes e Skills têm a coluna Time a
partir de `xl`.

## Modal Rodar (`RunWorkflowModal`)

Entrada (`{{entrada}}`), Task (só com o gatilho "Pela task" ligado ou quando o modal abre a
partir de uma tarefa, que já vem escolhida; tasks ativas), e o resumo de
pasta (com o caminho herdado do projeto ou do time quando o workflow não tem pasta própria), modelo,
permissão e limite por passo. O modelo da task escolhida vence o do workflow; modelo e permissão
vazios no workflow herdam os do time (`effectiveRunSettings`, a mesma regra do runner); com time, Rodar só libera depois de carregá-lo.
Em workflow compartilhado, o primeiro campo é **Rodar com o time**: o dono e os times ligados, com o que não
pode rodar desligado e o motivo ("falta escolher membros"). Vem escolhido o time do filtro da central, senão o
dono; pasta, modelo, permissão e o aviso de fila seguem o time escolhido, e a fila é uma por time. "Rodar de
novo", na execução, repete com o mesmo time.
Com uma execução do workflow em andamento, avisa e o
botão vira "Pôr na fila". Workflow com acesso total, próprio ou do time, exige marcar "Entendo e
quero rodar com acesso total" a cada vez. `Ctrl+Enter` roda.

A execução criada abre em `/workflows/runs/:id` (abaixo), sem mensagem. A que entra na fila não
abre e avisa por `message.info` ("Execução #N na fila: … já tem uma em andamento"): na central
a tela muda para a aba Execuções, no editor vai para `/workflows?tab=runs` e, pela tarefa, ela fica no
Histórico da tarefa.

## Exportar e importar pacotes (`components/packages/`)

Um time, workflow, agente ou skill vira um arquivo `.pamis.json` com tudo o que usa, e entra em outra
Pamis depois de uma prévia. Formato e regras no [ADR 0006](../adr/0006-pacotes.md); desenho no guia §8
"Exportar e importar pacotes". Esta seção vale também para a tela de [Times](19-times.md). O estado dos
dois modais fica em `usePackages` (um por página), os textos e as regras puras em `packageView.ts`
(testado) e as peças comuns em `PackageParts.tsx`.

**Exportar…** (`Download`, `exportMenuItem`) fica no `⋯`, antes do divisor do Excluir:

- Na lista (Workflows, Times, Agentes, Skills), abre a prévia direto.
- No cabeçalho do time, do editor de workflow, do agente e da skill, grava antes a edição pendente.
  Se ela não gravou, o modal não abre e a `message` diz "Não exportei: há mudança sem salvar nesta
  tela. Confira e tente de novo.".
- Desligado, com o motivo na dica: "Ponha em uso num time ou workflow antes de exportar." (item do
  Claude Code sem registro na Pamis) e "Resolva antes o aviso de mudança fora desta tela." (com esse
  aviso aberto).

**Importar** (`Upload`, `ImportPackageButton`) fica à esquerda do botão primário em Workflows, Times e
nas duas abas de Agentes e Skills. Vira só ícone, com a dica "Importar pacote", abaixo de `sm`
(em Agentes e Skills, abaixo de `lg`). No vazio de Workflows e de Times, aparece de novo ao lado de
Novo workflow e de Novo time. Todos abrem o mesmo modal e aceitam qualquer tipo de pacote.

### Modal Exportar (`ExportPackageModal`)

Título "Exportar time", "Exportar workflow", "Exportar agente" ou "Exportar skill"; 600 px.

| Estado | O que mostra | Botões |
| --- | --- | --- |
| Carregando | "Juntando o que vai no arquivo…" e `Skeleton` | Cancelar; Salvar arquivo… desligado |
| Prévia | o conteúdo abaixo | Cancelar, **Salvar arquivo…** |
| Salvando | a prévia | Salvando… em `loading`; Cancelar, X, Esc e clique fora desligados |
| Falha ao salvar | a prévia, com "Não deu para salvar o arquivo" no topo | Cancelar, Salvar arquivo… |
| Item excluído | "Este time não existe mais" (ou workflow, agente, "Esta skill…") | Fechar |
| Arquivo do Claude Code sumiu | "Falta um arquivo do Claude Code", com o nome do item | Fechar, Tentar de novo |
| Texto ou arquivo acima do limite | "O pacote ficou grande demais", com o item ou o teto de 10 MB | Fechar, Tentar de novo |
| Pacote que a importação recusaria | "Este pacote não poderia ser importado", com o item quando dá para saber | Fechar, Tentar de novo |
| Outra falha | "Não deu para juntar os itens do arquivo" ou "Algo deu errado com o pacote" | Fechar, Tentar de novo |

A prévia tem, nesta ordem:

1. O item: ícone, nome inteiro, tipo e descrição em até duas linhas, e a contagem ("Vão junto 2
   workflows, 8 agentes e 16 skills." ou "Vai só esta skill.").
2. O aviso "Revise o texto antes de publicar", sempre presente.
3. Os avisos do pacote, com as mensagens iguais juntas e os nomes embaixo: copiado do Claude Code,
   outros arquivos da skill que não vão, texto de plugin de terceiros, disparo retirado, passo sem
   ligação e ferramenta com comando ou caminho (`Bash(npm test)`), com a regra escrita.
4. "O que vai junto", por tipo e com contagem. Item com aviso leva `TriangleAlert`, com a mensagem na
   dica. Em time e workflow, uma linha diz o que não vai.

Salvar abre o diálogo do sistema com o nome sugerido (`squad-full-stack.pamis.json`). Cancelar o
diálogo volta à prévia. Salvo, o modal fecha e a `message` diz "Arquivo salvo em <caminho>" por 6 s.

### Modal Importar (`ImportPackageModal`)

Título "Importar pacote"; 640 px. O modal abre na hora, e o diálogo do sistema por cima dele.

| Estado | O que mostra | Botões |
| --- | --- | --- |
| Escolhendo o arquivo | "Escolha o arquivo do pacote. A prévia aparece aqui." e `Skeleton` | Cancelar; Importar desligado |
| Prévia | o conteúdo abaixo | Cancelar, **Importar** |
| Importando | a prévia | Importando… em `loading`; caixa, escolhas, Cancelar, X e Esc desligados |
| Falha ao gravar | a prévia e as escolhas, com "A importação falhou" no topo | Cancelar, Importar |
| Arquivo recusado | "Este arquivo não pode ser importado", "Este pacote é de uma Pamis mais nova", "O arquivo passa de 10 MB" ou "Não deu para ler o arquivo" | Fechar, Escolher arquivo… |
| Prévia que não vale mais | "A prévia venceu" ou "Um item que você escolheu usar não existe mais" | Fechar, Escolher arquivo… |

Cancelar o diálogo do sistema fecha o modal. Fechar o modal antes da resposta descarta a prévia que
chegar. Clique fora nunca fecha.

A prévia tem, nesta ordem:

1. O item, com a contagem ("Traz junto 2 workflows, 8 agentes e 16 skills." ou "O pacote traz só esta
   skill.").
2. **Permissões**, só se o pacote pede: "Este pacote pede acesso total e ferramentas liberadas" (ou
   só um dos dois), quem roda sem limite e as regras de cada item em mono. Com quatro itens ou mais,
   as regras ficam recolhidas em "Ver as ferramentas de 6 agentes". A caixa **Manter estas
   permissões** vem desmarcada; marcada, o botão vira **Importar com permissões**.
3. **Nomes que você já tem**, só se há agente ou skill repetido: "Agente · igual ao seu" ou
   "diferente do seu", e a escolha **Usar o que já existe** / **Criar outro**. Igual começa em usar;
   diferente, em criar. Item em "usar" sai do bloco de permissões. Sem nenhum pedido sobrando, o bloco
   some e a caixa volta desmarcada.
4. Avisos: a agenda que entra desligada é o primeiro; depois o desenho com erro, a skill com comando
   que roda sozinho e os limites de gasto ou de delegação diferentes do padrão, com os valores.
5. O resto, por tipo: "O que entra como novo" (com repetidos) ou "O que entra junto".

Ao terminar, abre o item importado, e a `message` conta o que entrou por 6 s: "Time Squad Full-stack
importado, com 2 workflows, 8 agentes e 15 skills. 1 item seu foi reaproveitado.". Se o item do pacote
foi reaproveitado, abre o seu e diz "Você já tinha a skill <nome>. Nada mudou." ou "… O resto entrou:
2 skills.".

### Teclado e largura

- Com a prévia pronta, o foco vai para o nome do item, nunca para o botão. `Tab` segue a ordem da tela
  e acaba no rodapé. O miolo recebe foco e rola pelas setas ("O que vai no arquivo" e "Prévia do
  pacote" para o leitor de tela).
- `Esc` fecha, menos ao salvar e ao importar. Cada escolha é um grupo próprio ("O que fazer com
  <nome>"): as setas trocam a opção só dele.
- Só o miolo rola. Título e rodapé ficam parados, com uma linha acima do rodapé enquanto há mais
  abaixo. Com erro, o miolo volta ao topo.
- Até 600 px, a descrição desce para baixo do nome, as regras para baixo do item e a escolha para a
  linha de baixo.

## Editor (`pages/WorkflowEditorPage.tsx`)

Protótipo `#workflow`. O canvas é `components/workflow/WfCanvas.tsx`, sobre `@xyflow/react`, dentro
de um `RegionBoundary`; o mesmo componente serve depois à execução e ao organograma (modo só leitura
e orientação vertical). O grafo é a coluna `workflows.graph`, gravada inteira por `workflow:update`.

- **Cabeçalho**: voltar para Workflows, trilha do projeto, nome editável no lugar (o campo acompanha o tamanho do texto,
  classe `ct-autow`), time (ou Global),
  "Acesso total" (`ShieldAlert`) quando liberado, pílula da execução em andamento (abre
  `/workflows/runs/:id`), indicador Salvo / Salvando… / Não salvo, Desfazer e Refazer (a partir de
  768 px), Problemas, Opções, Salvar (texto só a partir de `xxl`), Rodar e `⋯` (Exportar…). Rodar e
  `⋯` quebram de linha juntos.
- **Desfazer**: pilha de até 50 cópias do grafo (`editHistory.ts`, puro, e `useEditHistory.ts`),
  só do canvas: nome e Opções ficam fora. Arrastar um nó e digitar nas propriedades do mesmo nó
  viram um passo só enquanto não houver pausa de 1 s. A pilha é da tela: sair e voltar começa vazia.
- **Salvar**: automático 1,5 s depois da última mudança; Salvar e `Ctrl+S` gravam na hora; sair da
  tela com mudança pendente também grava. Falha deixa "Não salvo" e tenta de novo na próxima
  mudança; mudança feita enquanto grava também deixa "Não salvo" até a próxima gravação
  (`createSaveTracker`, em `editorSync.ts`, puro e testado).
- **Mudança de fora** (MCP `write_workflow`, outra tela): a cada `workflows:refresh` o editor relê o
  workflow e compara com a última versão gravada (`useRemoteChanges` + `remoteDecision`). Sem
  mudança pendente, recarrega sozinho; com mudança pendente, para de gravar e mostra um `Alert` de
  aviso com "Manter as minhas" (grava por cima) e "Carregar a versão nova" (descarta as suas). Enquanto o
  aviso está aberto, sair da tela não grava e Rodar espera a escolha. Por isso, com o aviso aberto,
  sair da tela pergunta antes: `modal.confirm` "Sair sem salvar?" (`TriangleAlert` em `warning`),
  com Ficar (foco inicial: fecha o modal e mantém a tela e as edições) e Descartar (`danger`: sai
  sem gravar). A guarda é o `useLeaveGuard` (`components/workflow/`; decisão pura e testada em
  `leaveGuard.ts`), ligado só enquanto o aviso está aberto. Como o app usa `HashRouter`, sem
  `useBlocker`, ela segura as gravações de rota (`history.pushState`/`replaceState`, por onde passam
  sidebar, voltar da tela, paleta, `app:navigate` e qualquer `navigate`), o clique em link
  `href="#/…"` e o `popstate` (voltar e avançar do histórico, desfeito com `history.go` e refeito no
  Descartar). Mudar só a query da mesma tela (`?tab=`, `?member=`) passa direto. Sem o aviso, nada
  pergunta e a tela grava ao sair. Workflow excluído por fora
  leva a "Este workflow não existe mais". Falha ao ler o workflow (outra que não "não encontrado")
  mostra "Não deu para carregar o workflow" com Tentar de novo (`LoadErrorAlert`).
- **Rodar** (botão ou `Ctrl+Enter`) recusa com Claude Code bloqueado ou com a gravação falha.
- **Paleta** (esquerda): Nós, Membros (só em workflow de time), Agentes (inclusive os descobertos
  no Claude Code: usar um cria o registro dele), Skills e busca. Arrastar
  para o canvas cria o nó onde soltou; duplo clique ou `Enter` cria no centro
  ou, se já houver nó ali, à direita do primeiro lugar livre (`freeSpot`), e o canvas se ajusta para
  mostrar todos. Skill arrastada para
  cima de um nó Agente ou Membro vira etiqueta tracejada (vale só naquele passo); com `Enter`, vai
  para o nó Agente ou Membro selecionado. Enquanto a skill passa por cima de um desses nós, ele fica
  realçado.
- **Seleção, copiar e colar**: `Ctrl+A` seleciona todos os nós (o painel mostra "N nós
  selecionados", com Duplicar e Apagar os passos). Arrastar um dos nós selecionados leva todos. Copiar leva os nós escolhidos e as ligações entre
  eles, nunca o Início; colar cria ids novos e desloca 48 px (de novo, se cair em cima de outro nó);
  Duplicar copia e cola de uma vez, deslocando 32 px e com "(cópia)" no título. A área de cópia vale entre workflows enquanto o
  app está aberto (`copySelection`/`pasteClip` em `workflowEditor.ts`).
- **Menu do botão direito** (a partir de 768 px): no nó Duplicar, Copiar, Abrir agente (nó Agente),
  Abrir no organograma (nó Membro: a tela do time com o membro selecionado) e Apagar, desligados no Início; na ligação Apagar; no fundo Colar, Selecionar tudo, Organizar e
  Ajustar à tela. Clicar com o direito num nó ou ligação também o seleciona.
- **Canvas**: fundo pontilhado (grade de 16 px, os nós encaixam nela), Aproximar, Afastar, Ajustar
  à tela, Organizar e Travar edição no canto inferior esquerdo e minimapa no direito (some com o
  canvas abaixo de 560 px). No editor, o minimapa pinta cada nó com a cor do tipo (paleta
  categórica, `WORKFLOW_NODE_SLOT` em `theme/semantic.ts`: Início, Agente, Membro, Instrução,
  Condição, Pergunta e Fim; o Comando fica no tom neutro `muted`, fora da paleta categórica), com contorno em `colorBorder` e o selecionado com contorno de 2 px em
  `colorText`; cada nó tem a dica "Tipo · título". O minimapa é focável e, no hover ou no foco, abre
  o `Popover` "Tipos de nó" com amostra, ícone e nome. Na execução e no organograma (sem
  `typeColors`) o selecionado segue na cor primária; no organograma os demais nós ficam em
  `colorBorder` (`miniRunColor` em `runView.ts`). Na execução (prop `runStates`, vinda de
  `nodeRuns`) o estado vai na forma, não só no tom (`miniRunShape` em `runView.ts`, desenhado por
  `RunMiniNode`): passo que chegou (estado diferente de "Não chegou") fica cheio em
  `colorTextSecondary`; o que não chegou fica sem preenchimento, só com contorno tracejado de 1 px em
  `colorBorder`; o selecionado mantém a forma na cor primária e ganha um anel de 1,25 px em
  `colorText`, 2,5 px para fora do nó. Esse minimapa também é focável e, no hover ou no foco, abre o
  `Popover` "Passos no minimapa" com as amostras Chegou, Não chegou e Selecionado; cada nó tem a
  dica "Tipo · título · estado". Nos três minimapas, clicar leva o canvas até o ponto, no mesmo zoom
  (`onClick` com `setCenter`); arrastar move a vista e a roda dá zoom. Organizar usa `@dagrejs/dagre`
  (`canvasLayout.ts`, puro): da esquerda para a direita no workflow, de cima para baixo na
  orientação vertical; o laço fica fora do cálculo, e o canvas se ajusta à tela depois. Travar
  impede arrastar, ligar, religar e soltar da paleta no canvas ("Edição travada" no rodapé) e trava o
  campo Destino do painel da ligação (a trava mora na página e é passada ao canvas e ao painel);
  Organizar, o resto do painel, o menu e os atalhos continuam valendo. Só
  com o Início, o centro diz "Arraste um nó da paleta para o canvas e ligue o Início a ele".
  Arrastar da alça de saída até outro nó liga; a ligação é conferida por `canConnect`
  (`shared/workflowGraph.ts`) e, recusada, diz o motivo. O Início tem uma alça de entrada invisível
  (`ct-wf-closed`), que só aparece, em vermelho, quando uma ligação é arrastada até ela: soltar ali
  diz "Nada liga no Início.". Cada alça tem `data-testid` `handle-<nó>-entrada`, `-saida`, `-sim` ou
  `-nao`. Uma ligação que fecha um laço pela Condição
  nasce tracejada com "até 3×". Saídas da Condição e da Pergunta de confirmar levam o rótulo Sim/Não.
  **Religar**: a ligação selecionada, ou com o mouse em cima, mostra uma alça na ponta de chegada
  (só essa ponta religa). Ao arrastar, a ligação original fica tracejada a 35%, os nós que recusam
  ficam a 45% com cursor de proibido e, sobre eles, um chip com `CircleSlash` mostra o motivo
  (`reconnectRefusal` → `canConnect`); os que aceitam acendem a alça de entrada, o nó sob o cursor
  ganha o realce de soltar, e a dica do canto
  vira "Solte sobre um nó para religar · fora de um nó, a ligação fica como estava". Soltar sobre um
  nó (no corpo ou na alça) chama `reconnect` (`workflowEditor.ts`, puro e testado): mantém id,
  saída e limite de voltas, vira laço com "até 3×" quando passa a fechar um laço pela Condição (basta
  um dos caminhos de volta passar por ela), e a recusa sai em `message.warning`. Soltar no vazio ou
  no próprio destino não muda nada.
- **Cartão de nó** (`WfNode.tsx`): ícone e tipo, título com reticências, agente (ou membro), modelo
  e de onde vem, sessão (abre, continua, nova, bifurca; "· no nó" quando o nó troca o padrão), aviso
  "Agente muda: instruções no prompt", chips de skill, prompt da Instrução em 2 linhas, regra da
  Condição, tipo de resposta, pergunta ("Sem pergunta" quando vazia) e prazo da Pergunta (`Bell`,
  "Expira em …" ou "Sem prazo: espera você", `deadlineText`), o Comando (ícone `SquareTerminal` em
  caixa neutra `ct-wf-ico cmd`, a mesma da paleta e do passo na execução; o comando em mono, 2 linhas com reticências e o texto inteiro na
  dica, "Sem comando" quando vazio; "Até N min · sem modelo"; `{{no.<saída>.saida}}`; na execução,
  "Código N · deu certo/falhou") e resultado do Fim. Erro: borda vermelha e `CircleX` com a lista na dica; aviso:
  "Expira em …" ou "Sem prazo: espera você", `deadlineText`), esforço e limite de turnos dos nós de
  trabalho (`Gauge`, "Esforço baixo · até 12 turnos · saída JSON", `tuningText`; some quando
  não há nenhum) e resultado do Fim. Erro: borda vermelha e `CircleX` com a lista na dica; aviso:
  `TriangleAlert`.
- **Propriedades** (direita, `WfProps.tsx`): sem seleção, o resumo do workflow e os atalhos;
  ligação, o campo Destino (todos os nós; os que recusam ficam desabilitados com o motivo ao lado;
  travado junto com o canvas, com a dica "Edição travada: destrave o canvas para mudar o destino.")
  e, no laço, o limite de voltas (1 a 10); nó, o formulário do tipo (agente, prompt com
  variáveis, modelo herdado, sessão, skills; nos nós de trabalho (Agente, Membro, Instrução), abaixo
  do Modelo, a sugestão "Para <tipo de trabalho>, sugerimos <modelo>" com "Usar" (`WandSparkles`,
  `suggestModel` em `workflowEditor.ts`: coleta e resumo sugerem Haiku 5.5, documentação Sonnet 5.6,
  código, plano e revisão Opus 5.6, pelas palavras do título e do prompt; some quando o modelo do
  passo, ou o herdado, já é o sugerido), o Esforço (Segmented Baixo, Médio, Alto, Padrão, com a dica
  de cada um; Padrão grava `null`) e o Limite de turnos (1 a 500, vazio "Sem limite"; a dica diz que
  no limite o passo para e conta como falhou), o Formato da saída (Segmented Texto curto ou JSON;
  no JSON, a lista de campos com nome em fonte mono, tipo Texto, Número, Sim ou não e Lista de
  textos, e "Tirar campo", desligado quando sobra um; nasce com `resumo`; nome fora de
  `OUTPUT_FIELD_NAME` ou repetido fica vermelho com a regra abaixo; nome até 64 letras; "Adicionar
  campo" usa o primeiro `campo_N` livre e desliga em 20 campos, `MAX_OUTPUT_FIELDS`) e a linha "O material
  longo vai para `passos/<id>-<passo>.md`, na pasta da execução" (com a **Saída curta** desligada nas
  Opções, a opção vira "Texto", a dica diz "A resposta inteira vai para o próximo passo." e a linha do
  arquivo some); no Membro, a Sessão do Claude Code explica que numa
  volta do laço ele começa uma sessão nova com o resumo do que já entregou; membro com o alerta "Membro, não Agente", o agente principal
  (abre a tela dele), os agentes de apoio ("Apoio", nomes com reticências e a lista na dica), chefe, quem está abaixo, os limites de delegação do time e as skills; Condição por regra
  ou por IA (critério e modelo, gravado em `node.model`; vazio usa o Haiku 5.5), com as saídas; Pergunta
  com o alerta "A execução para e pergunta a você", Tipo de resposta (Confirmar ou negar / Texto;
  trocar para Texto apaga a saída Não e a Sim vira a saída única, e o caminho inverso põe as saídas
  em Sim: `setQuestionAsk` em `workflowEditor.ts`), Pergunta com as variáveis, Prazo (Sem prazo, 1
  hora, 4 horas, 1 dia; a dica diz o que acontece sem resposta), Saída `{{no.<id>.saida}}` e, no
  confirmar, as saídas; Comando com "Roda sem modelo: não gasta tokens.", o campo Comando (mono,
  erro quando vazio, aviso quando destrutivo) com "Roda na pasta da execução: <pasta>" (a mesma do
  resumo), o alerta "Comando que apaga pede confirmação" (info) ou "Este comando apaga ou reescreve"
  (aviso, pelo `dangerousCommand` de `src/shared`), Tempo limite (1 a 120 min, padrão 10), Saída
  `{{no.` + nome + `.saida}}` (letras minúsculas, números e hífen; vazio volta ao id do nó; nome
  repetido é erro) e Código de saída (0: deu certo, outro: falhou; a Condição por regra lê o código,
  e a dica da Regra diz "Pelo código de saída de …" quando o nó anterior é um Comando); Fim ok ou falhou), o campo **Ligar a** (nó com ramos: "Sim: ligar a" e "Não:
  ligar a"), que é o caminho por teclado para criar ou trocar a ligação de cada saída (opções e
  recusas como no Destino, travado junto com o canvas; `NodeLinks`), e Apagar nó. A saída da Pergunta entra nas variáveis dos
  outros nós. O campo Skills (`SkillsField`) é o mesmo no Agente e no Membro: as do
  agente (no Membro, o agente do cargo) sem borda e só leitura, no Membro também as dos agentes de
  apoio (`BotMessageSquare`, dica "Do agente de apoio <nome>"; `supportSkills` em
  `workflowEditor.ts`, também no cartão do nó e ao soltar uma skill), as extras do passo tracejadas e
  removíveis, e o Select "Adicionar skill só neste passo" só com as skills que o time enxerga.
  Trocar o agente do nó Agente ou o membro do nó Membro tira das extras só as que o agente novo já
  tem (`splitExtras`), com uma mensagem dizendo quais saíram; as outras extras ficam. O
  Início não é apagado. O resumo mostra em Limites o teto por passo (quando
  há) e o tempo limite. Sem nó selecionado, o resumo do workflow traz também Membros (só em
  workflow de time: "Sessão nova, com resumo" ou "Continuam a própria sessão") e Passo ("Enxuto"
  com `Feather` ou "Com a sua configuração").
- **Problemas**: `validateWorkflowGraph` com os agentes e os membros do time, mais o aviso de nó
  Agente com agente de projeto do Claude Code (`projectAgentIssues`); contador no botão,
  lista no popover e clique leva ao nó. Erro impede rodar, aviso não.
- **Opções** (`WfOptions.tsx`, gaveta): Geral (nome, descrição, time, projeto, pasta com
  "Escolher pasta", que abre o seletor do sistema por `workflow:pickDirectory` e só preenche o
  campo), Execução (modelo, sessão única ou nova por passo; em workflow de time, **Sessão dos
  membros**: "Nova, com resumo do que veio antes" (padrão) ou "Continuar", `workflows.member_session_mode`,
  que vale para todo nó Membro no padrão; tempo limite e teto de gasto por passo,
  `workflows.step_budget_usd`; vazio, sem teto por passo; e o interruptor **Passo enxuto**,
  `workflows.lean_steps`, ligado por padrão: ligado, lista em etiquetas o que o workflow liga (MCP da
  Pamis, os agentes dos nós e dos membros e as skills deles, `leanItems` em `workflowCentral.ts`);
  desligado, "Desligado, o passo carrega tudo o que o seu Claude Code tem."; abaixo, na mesma linha
  (`OptSwitch`) e ligados por padrão, **Agentes de apoio da Pamis** (`helper_agents`), **Ferramentas
  prontas** (`step_toolset`) e **Saída curta** (`short_output`); com a Saída curta desligada, o Formato
  da saída do nó diz "Texto" no lugar de "Texto curto" e perde a linha do arquivo) e Permissões (Restrita ou Acesso total,
  que pede confirmação, e o campo **Ferramentas permitidas**, `WfAllowedTools.tsx`) e Gatilho: "Tarefa recebida" (só leitura, quando o workflow está na
  entrada de um time), Manual (sempre), "Pela task" (interruptor; aparece no campo Workflow das
  tarefas e o modal Rodar oferece a task; aberto a partir de uma tarefa, o modal mostra a task
  mesmo com o interruptor desligado) e Agenda (interruptor; Diário, Dias da semana ou
  Intervalo em horas, com a hora). Desligar a agenda guarda o horário e a central mostra
  "· pausada". Os times e membros vêm de `workflow:editorContext`; a entrada do time, de `team:list`.
- **Times que usam este workflow** (Opções, depois de Geral, só em workflow de time; `WfSharedTeams.tsx`, regras
  puras em `sharedWorkflow.ts`): o dono, só leitura, e cada time ligado com "Pronto para rodar", "Falta escolher N
  membros" (o item abre sozinho) ou "Não roda: <motivo>". Aberto, uma linha por membro que o grafo usa ("<título do
  nó> · <cargo>") com o `Select` dos membros do outro time, a pasta própria do workflow e as skills que não vão no
  passo. Trocar quem faz grava sozinho quando não falta ninguém (`workflow:linkTeam`). **Adicionar time** abre com a
  sugestão (`suggestMemberMap`) e só grava no botão, desligado enquanto falta alguém ou o grafo usa um agente que o
  time não enxerga; se o time ganha acesso total, ou se já tem e passa a agir na
  pasta do workflow, confirma antes. **Tirar time** confirma; recusado (execução ativa, membro ou entrada que usa o
  workflow), um aviso diz o motivo. Toda gravação salva antes o que estiver pendente no canvas. O editor e o nó
  Membro continuam mostrando o time dono.
- **Ferramentas permitidas** (Opções → Permissões): as regras de `workflows.allowed_tools`, que
  valem em todo passo restrito do workflow somadas às do agente. Lista com borda, uma linha por
  regra em mono; a que veio do "Sempre permitir" mostra a origem guardada no workflow ("Sempre
  permitir" na execução #57, hoje às 11:10) e **Ver no Feed**, que abre `/feed?id=<item>` só
  enquanto o item existe (`useFeedItem`); a adicionada à mão mostra só a regra. `X` remove sem
  confirmação, com `message`. Adicionar: `AutoComplete` com as ferramentas comuns + Adicionar
  (Enter também); regra com `-` ou repetida mostra o erro abaixo e não entra (o zod recusa de novo
  no main). Vazio: caixa tracejada "Nenhuma ainda…". Com acesso total (próprio ou do time) a lista
  some e fica a linha "Com acesso total, o passo não pede permissão nem consulta as ferramentas
  permitidas", com quantas regras ficam guardadas. Salva junto com o resto do workflow
  (`workflow:update`); um "Sempre permitir" com o editor aberto recarrega a lista, ou abre o
  conflito se houver edição pendente.
- **Início**: o cartão e o painel mostram o gatilho que vale (entrada do time, agenda ligada,
  "Manual ou pela task" ou "Manual"); o painel tem "Mudar gatilho", que abre as opções, e o menu do
  nó (clique direito) também. O resumo do workflow lista agenda ligada, "Pela task" e "Manual".
- **Agenda**: varredura por minuto no main, só com o app aberto. Hora perdida com o app fechado
  roda uma vez ao abrir, não uma por atraso; workflow com erro pula a vez com notificação. Regras
  no ADR 0003.
- **Modelo e versão** (`ModelField`, `tasks/ModelField.tsx`; agente, nó, Condição por IA, workflow, time
  e modo de trabalho): sugere as versões conhecidas (Opus 5.6) e grava o id completo
  (`claude-opus-5-6`). Texto sem versão é recusado com "Informe o modelo com a versão…" e o campo
  volta ao valor anterior; o MCP recusa igual (`settleModel` em `shared/workMode.ts`). Apelido já
  gravado, ou vindo de um pacote antigo, segue rodando e nunca é trocado sozinho: o campo fica
  amarelo, com "Sem versão, o Claude Code usa a que ele escolher. Escolha a versão exata."
  Ordem na execução: nó, agente, tarefa, workflow, time.
- **Trabalho paralelo**: com a opção ligada no modo de trabalho da task, a execução roda no worktree
  dela (`runWorktree.ts`): volta ao gravado em `worktree_dir` ou cria
  `.claude/worktrees/<id>-<nome>` na branch `feature/<id>-<nome>`, a partir da `git_branch` da task ou
  do `HEAD`, e grava os dois na task. É um worktree por task, nunca apagado pela Pamis; a retomada
  volta à mesma pasta. Pasta sem git, ou que já é um worktree, roda onde está; se o git falha, a
  execução falha com o motivo. O máximo de subagentes da task vai a cada passo por
  `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`. O modal Rodar mostra a pasta principal, não o worktree.
- **Pasta da run**: a da task (ou do projeto dela), depois a do workflow, a do projeto do
  workflow, a do time e por fim a pasta pessoal (`runWorkingDir` em `workflowRunPlan.ts`). O modal
  Rodar mostra a que vale. Pasta protegida (sistema, pasta pessoal inteira, `~/.ssh`,
  `~/.gnupg`, `~/.config`) é recusada ao salvar o workflow ou o time (o autosave mostra "Não
  consegui salvar: Pasta protegida…") e faz a execução falhar antes do Claude Code abrir; sem pasta
  nenhuma, a pasta pessoal só é recusada com acesso total (`runDirRefusal`). A pasta só é fixada quando a execução sai da fila; por isso trocar a
  pasta ou o projeto de uma task com execução de acesso total na fila pede confirmação antes
  (`taskDirChanges` em `workflowService.ts`, modal no detalhe da tarefa, `confirm_token` no
  `update_task`; ver [02-detalhe-da-tarefa.md](02-detalhe-da-tarefa.md)). O passo recebe em `--max-budget-usd` o menor entre o teto por passo e o
  que sobra do teto do time.
- **Atalhos**: `Delete`/`Backspace` apaga a seleção (o Início fica), `Ctrl+Z` desfaz,
  `Ctrl+Shift+Z` (ou `Ctrl+Y`) refaz, `Ctrl+C` copia, `Ctrl+V` cola, `Ctrl+D` duplica, `Ctrl+A`
  seleciona tudo, `Ctrl+S` salva, `Ctrl+Enter` roda, `Shift+1` ajusta à tela e `Esc` limpa a
  seleção. `Tab` passa pelos nós, `Enter` seleciona o nó com foco e as setas movem o selecionado.
  Os de edição não valem em campo de texto nem abaixo de 768 px; `Ctrl+C` com texto selecionado copia
  o texto.
- **Larguras**: três colunas a partir de 1200 px (`xl`); abaixo disso, "Adicionar nó" e
  "Propriedades" abrem gavetas; abaixo de 768 px o canvas só mostra, e dá para ver, rodar e mudar as
  opções.

"Abrir no organograma" também aparece no painel do nó Membro, abaixo do campo Membro.

Ainda não: linhas-guia de alinhamento e o botão "+" na saída do nó (fora do plano).

## Execução (`pages/WorkflowRunPage.tsx`)

Protótipo `#execucao`. Os dados vêm de `hooks/useWorkflowRun.ts`: `workflowRun:get` (a run, a árvore
de passos de `runStepTree`, as sub-execuções disparadas pelos membros e a execução pai), relido (com debounce, via
`useLiveLoad`) a cada evento `workflow:runEvent` sem texto da própria execução, das do mesmo
recebimento e das sub-execuções (de qualquer uma enquanto ela está na fila) e a cada `workflows:refresh` (workflow excluído por fora leva
a execução junto, e a tela passa a "Esta execução não existe mais"; falha de leitura mostra "Não deu
para carregar a execução" com Tentar de novo); o log do passo aberto vem de `workflowRun:log` e é relido quando
chega texto novo dele. As regras de tela são puras em `components/workflow/runView.ts` (testado):
estado de cada nó, caminho percorrido, "volta N de M" no laço, o laço que pausou e a saída dele,
contadores, por quem a fila espera e o stream-json do Claude Code em linhas (`parseStepLog`, sobre
`shared/claudeStream.ts`).

- **Cabeçalho**: voltar para Execuções, trilha com o workflow, "Execução #id" e o estado; origem
  (Manual, Agenda, Task, MCP, Time, ou "Sub-execução de #id" para a run que um membro disparou;
  execução de uma entrega de projeto mostra antes "Projeto <nome>" com link para o projeto,
  `delivery_project`), a
  task, a posição no recebimento ("2 de 3, em cadeia") e "Próxima"; início, duração (corre enquanto
  roda), custo (com o teto do time, em `warning` a partir de 80%), delegações e nível contra os
  limites do time, tokens da execução (`Hash`, "N tokens" = entrada + saída de todos os passos e
  delegações, fora o cache; só quando algum passo tem telemetria) e sessões. Ações: **Auto mode** (`Switch`, só com a execução ativa) aprova sozinho
  os pedidos de permissão (Permitir) e responde Sim às perguntas Confirmar (nó Pergunta e
  `ask_user`) da execução e das sub-execuções dela; comando destrutivo também é
  permitido quando o texto dele prova que fica dentro da pasta da execução. Continuam esperando:
  comando destrutivo fora dela ou com `sudo`, edição de arquivo (`Write`/`Edit`) fora dela,
  `git push` forçado ou que apaga e pergunta de texto. Ver `docs/mcp-server.md`. Ligar responde na
  hora os pedidos já abertos. Fica na execução raiz
  (`workflow_runs.auto_mode`, `workflowRun:setAutoMode`); a resposta passa pelo `answerFeed` de
  sempre, então o item fica no Feed como respondido, sem notificação do sistema. Cancelar (com
  confirmação) enquanto está na fila, rodando, pausada ou aguardando; Rodar de novo com a mesma entrada (pede confirmação com acesso total; desligado na
  sub-execução) quando acabou; Abrir workflow.
- **Aguardando você**: para cada pergunta aberta da execução no Feed (`useFeed` com `run_id` e
  `state: 'aguardando'`), um aviso `warning` com `MessageCircleQuestion`: "Aguardando sua resposta
  desde <hora>: <título>", o corpo, os botões de resposta (`FeedAnswer`, o mesmo do Feed) e a nota de
  que o app pode fechar e de que a fila do time espera junto; quando quem pergunta é um passo do
  Claude Code, a nota diz também que o tempo esperando não conta no limite do passo e que ele
  retoma por `--resume` (o nó Pergunta não tem sessão nem limite, então não cita). **Abrir no Feed** (`Bell`) leva a `/feed?state=aguardando&id=<item>`, com o
  item aberto. A Pergunta de uma sub-execução aparece na tela dela (o item do Feed leva para lá); na
  execução pai, o passo que rodou o `run_workflow` fica em aguardando (e a execução também, quando
  é o passo do grafo de uma execução de topo) até a sub-execução terminar.
- **Pedido de permissão**: num passo com permissão restrita, uma ferramenta fora da lista vira um
  item `permissao` (título "<passo> quer usar <ferramenta>") no mesmo aviso: o bloco mono com a
  ferramenta e a entrada (o comando, a URL, o arquivo ou o JSON), "Sempre permitir <regra> neste
  workflow" e Permitir/Negar. "Sempre permitir" grava em `workflows.allowed_tools`, com a execução e o
  item do Feed como origem; a regra aparece em Opções → Permissões → Ferramentas permitidas. No Bash
  composto, "Sempre permitir comandos assim" abre etiquetas editáveis, uma por parte (`cd *`,
  `git log *`), e vale já no passo que está rodando. Nas Opções, `git log *` sem `Bash(…)` é aceito. Ver `docs/mcp-server.md`, "Pedido de permissão de ferramenta".
  Comando git ou rm destrutivo (`git push --force`, `git reset --hard`, `rm -rf`…) pede o mesmo
  item em qualquer passo, inclusive com permissão total, e cada vez de novo: o corpo diz qual
  comando é e o item vem sem "Sempre permitir" (nada é gravado no workflow). Ver
  `docs/mcp-server.md`, "Comando destrutivo (git e rm)".
- **Avisos**: pausada no limite do laço com Voltas a mais (1 a 10) + Continuar, Seguir pela outra
  saída da Condição e Encerrar (`workflowRun:resumeLoop`); "Problema no nó X" com Ver nó (e Copiar
  comando quando é login); na fila, por quem espera (a vez do time ou do workflow, ou uma vaga no
  app); gasto perto do teto; limite de delegações atingido; cancelada.
- **Canvas**: o mesmo `WfCanvas`, só leitura, com o grafo guardado na run (`graph_snapshot`). Cada
  nó leva o chip de estado sobre a borda (Ok, Rodando, Pausada no limite, Falhou…), a borda na cor
  do estado quando não é ok e, no corpo, o que aconteceu: modelo usado, sessão (4 caracteres e nova,
  continua ou bifurcada), "Delegou a …", delegações recusadas e volta, duração e custo em mono. O
  que não chegou fica tracejado e esmaecido, com as linhas do editor. A ligação percorrida fica mais
  grossa. Clicar num nó abre o último passo dele.
- **Passos** (à direita a partir de 1200 px, abaixo do canvas antes disso): lista com estado,
  título, volta e ramo da Condição ou da Pergunta, duração e custo. As delegações ficam em árvore sob o passo do
  membro (recolhíveis), com a recusada (`CircleSlash`, "recusada") no meio delas, e as
  sub-execuções abrem a tela delas. O passo aberto mostra Delegado por (com o nível), agente,
  modelo, sessão (Abrir no terminal e Copiar comando), custo e as abas Log (ao vivo enquanto roda),
  Prompt (Instrução na delegação; o prompt já com as variáveis trocadas) e Saída; a aba escolhida
  vale para o próximo passo aberto. A recusada mostra o motivo; ela é um passo `recusada` gravado
  pelo runner, fora da contagem do limite de delegações.
- **Membros**: cargos no canvas, nos passos e em "Delegado por" vêm da cópia do organograma
  guardada na run (`team_snapshot`, `runMembers` em `runView.ts`), então membro apagado ou cargo
  renomeado depois não muda a execução antiga. Run de antes da cópia usa os membros de hoje do time.
- **Abrir no terminal**: abre o terminal embutido da task da execução (ou do projeto do workflow) e
  roda `cd <pasta da execução> && claude --resume <sessão>`; sem task nem projeto, copia o comando.
  A pasta é a que a execução usou de fato (`workflow_runs.working_dir`, gravada pelo runner);
  execuções de antes dessa coluna usam a do workflow ou a do time (`runResumeDir`).
- Execuções de antes desta tela não têm o prompt guardado: a aba diz isso.
- O passo da Pergunta não abre o Claude Code: o log diz "Pergunta enviada ao Feed às HH:MM, sem
  chamar o Claude Code." e, enquanto espera, "Esperando sua resposta. O app pode fechar: a pergunta
  fica guardada e a execução segue quando você responder."; depois, a resposta. A aba Prompt traz
  o texto que chegou ao Feed.
- O passo do **Comando** também não abre o Claude Code: na lista leva "código N" ao lado do título; o
  passo aberto mostra Comando (mono, reticências e o texto inteiro na dica, que abre também pelo foco do teclado), Código (`CircleCheck` ou
  `CircleX` em `colorTextTertiary`, o número e "deu certo", "falhou e parou a execução" ou "falhou; a
  Condição seguiu por Sim/Não"), Duração ("de até N min") e Custo "Sem modelo, sem tokens". Código
  diferente de zero com Condição depois fica Concluído e sem alerta de erro: o tom é neutro. As abas
  são Fim da saída (`$ <comando>`, "Sem modelo. Pasta da execução: <pasta>" e o fim da saída) e
  `{{no.<saída>.saida}}`; não há aba Prompt. Com código diferente de zero, a saída fica no tom secundário.

O aviso de teto tem **Configurar**, que abre o time na aba Configuração (`/teams/:id?tab=config`),
e o nome do time no cabeçalho abre a aba Fila do time. "Copiar comando" no aviso de falha copia
`claude /login` quando o erro (da execução ou do passo) é de login e, nas outras falhas,
`cd <pasta> && claude --resume <sessão>` do passo que falhou (`failureCommand`, a mesma montagem de
"Abrir no terminal"); sem sessão, o botão não aparece. Se o arquivo de um agente ou skill do Claude
Code não abre, a tela mostra o motivo e "Tentar de novo".

### Agentes de apoio no log

No passo de um membro, a chamada a um agente de apoio (`tool_use` `Agent`, ou `Task` no Claude Code
antigo) vira a linha "Chamou o agente de apoio <nome>" com `BotMessageSquare`, no texto normal (não
secundário), e **Ver instrução** abre e fecha a instrução que o membro mandou (`aria-expanded`).
Quando o apoio responde, a resposta vem na linha seguinte, com `←`. O nome sai de
`supportAgentCall` (`runView.ts`): `crafytask-agent-<id>` casa pelo id com os apoios do membro na
cópia do organograma (`team_snapshot`, `support_agents` com `agent_name`); o resto casa pelo nome do
agente no Claude Code (`external_name`) ou pelo nome. Sem casar, fica o nome técnico, e é o que
aparece em execução de antes da lista de apoios na cópia. Se o Claude Code recusa a chamada
(`tool_result` com erro de permissão ou de agente inexistente), vem logo abaixo "Recusado: …" com
`BotOff`, no tom das tools: para um agente fora da lista, "<nome> não é agente de apoio de <cargo>,
que segue com os da lista."; nos outros casos, o erro como veio. Outro erro do apoio (abortou, por
exemplo) não é recusa: sai como erro, "O agente de apoio <nome> falhou: …". Membro sem apoio e nó
Agente mostram a chamada como qualquer outra tool. O texto e o raciocínio do apoio
(`--forward-subagent-text`) e o custo por apoio ficam de fora: o custo do passo já soma os apoios.

### Pergunta e permissão no log

Quando um passo do Claude Code pergunta (`ask_user`, membro em modo iterativo) ou pede uma
ferramenta (`ask_permission`), o runner grava linhas de sistema no próprio `.jsonl` do passo, como
`{"type":"pamis","note":…,"text":…}`; `claudeStream.ts` as lê como evento `note` e `parseStepLog`
as mostra no tom secundário, com o ícone da nota. Os textos saem de `src/main/stepNotes.ts` (puro,
testado):

- Ao pedir permissão (`ShieldQuestion`): "<ferramenta> está fora da lista do workflow: pediu sua
  permissão às HH:MM. O tempo esperando não conta no limite de N min do passo."; ao perguntar
  (`MessageCircleQuestion`): "<cargo ou passo> perguntou às HH:MM: “<pergunta>”. O tempo esperando…".
- O log só recebe acréscimos: a linha do pedido fica e a da resposta vem abaixo dela.
- No detalhe do passo e da delegação (`RunTime.tsx`): a linha de agora (Pensando, Rodando + comando,
  Esperando o membro, Esperando você, com "há X") e **Onde foi o tempo**, barras por modelo, comandos,
  equipe e você. Logo abaixo, **Consumo do passo** (ou **Consumo da delegação**): tokens de entrada
  e de saída, cache lido e gravado, turnos ("N de M" quando o nó tem limite de turnos), o modelo que
  rodou (`actual_model`, o id completo), tempo em Bash e nas outras ferramentas e as três ferramentas mais usadas
  (chip com o número; "+N" com o resto no tooltip). Números com separador de milhar do pt-BR
  (`formatCount`). Passo sem telemetria (antigo, Condição por regra, Pergunta, recusado) não mostra
  o bloco. Abaixo da lista ficam recolhidos "Tempo da execução inteira" (com mais de um passo) e
  "Consumo da execução inteira" (soma de passos e delegações, `sumUsage` em `runView.ts`). O
  Modelo mostra o que rodou de fato e a origem ("padrão do seu Claude Code" quando ninguém escolheu).
- Ao responder: "Você permitiu." (com "(sempre neste workflow)" no Sempre permitir) ou "Você
  respondeu Sim/Não/: “<texto>”." com `CircleCheck`; "Você negou." com `CircleSlash`, e "… sem a
  ferramenta" no fim; prazo vencido com `Hourglass` e o motivo. Segue "O passo seguiu." quando o
  processo ainda esperava a resposta, ou "O passo retomou pela sessão <id> (--resume)." quando ele
  já tinha parado e a resposta o relançou ("O passo não retomou." se não havia sessão ou o prazo
  venceu).

Com o processo vivo a linha vai pelo mesmo stream que grava a saída dele; sem processo, é
acrescentada ao arquivo. O log abre em modo de acréscimo, então o passo relançado por `--resume`
continua o mesmo arquivo em vez de apagá-lo. O nó Pergunta não tem processo e mantém o log próprio
acima.

## Sidebar

Item Workflows (`Waypoints`) no grupo Automação, abaixo de Times, com o número de execuções pausadas
ou aguardando sua resposta; a dica separa as duas ("1 execução pausada e 2 aguardando sua
resposta").

## Barra de status e paleta

- A barra de status (`StatusBar`) mostra `Waypoints` e "N rodando · N pausada(s) · N aguardando você
  · N na fila", só
  com as partes diferentes de zero, e some quando nada está ativo. Clicar (ou Enter) abre
  `/workflows?tab=runs`. Conta com `listWorkflowRuns({ status: ACTIVE_RUN })`, relido nos eventos
  de execução e em `workflows:refresh`.
- A paleta (`Ctrl+K`) tem "Ir para Workflows" (como toda tela da sidebar) e o grupo "Execuções":
  todas as ativas primeiro, completadas até 5 com as mais recentes, "Execução #id · workflow" com o
  estado na dica, abrindo a execução.
- A aba fica num `RegionBoundary` próprio: um erro ao listar não derruba a central. A central lê
  workflows e execuções em separado (`useWorkflows`); se só as execuções falham, a aba Execuções
  mostra "Não deu para carregar as execuções" com Tentar de novo (`LoadErrorAlert`) e a aba
  Workflows segue, com o mesmo aviso no topo, "—" em Última execução e 7 dias, e sem o contador da
  aba Execuções.

## Desenhado, ainda sem código

Mockup #1636; regras no guia §8, "Eficiência dos workflows". Cada subtarefa leva o texto para a seção
da tela quando entrar.

- **Opções → Execução** (#1638, `#opcoes-de-eficiencia`): Agentes de apoio da Pamis, Ferramentas prontas
  e Saída curta, abaixo do Passo enxuto e na mesma linha dele, ligados por padrão.
- **Execução** (#1640, `#passo-no-limite`): passo que parou no limite de turnos, com Retomar passo.
- **Feed** (#1637, `#laco-do-passo`): aviso de passo que repete a mesma chamada.
