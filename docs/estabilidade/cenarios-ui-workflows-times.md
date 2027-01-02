# Cenários de teste de interface — Workflows, Times, Agentes, Skills e Feed

Cenários para Playwright dirigindo o app Electron real. Base: branch `chore/estabilidade-analise`.
Nada aqui foi executado: os textos e rótulos vieram da leitura do código e dos docs de tela.

Fontes: `CLAUDE.md` ("Workflows e Times", "Feed", "MCP server"), `docs/ui/18-workflows.md`,
`docs/ui/19-times.md`, `docs/ui/20-feed.md`, `docs/ui/02-detalhe-da-tarefa.md`,
`docs/design/guia-de-design.md` (§8 "Workflows e Times" e "Feed", §9, §11, §14),
`docs/estabilidade/analise/a-workflows-times.md` (WF-xx) e
`docs/estabilidade/analise/c-integracoes-ciclo-renderer.md` (APP-xx).

Meta: o usuário monta, roda e acompanha sem travar, sem perder edição e sem recarregar a tela. Cada
cenário confere uma regra de negócio ou de design, não só o clique.

## Como o Playwright roda isto

Hoje não há Playwright no `package.json`, e o `e2e/harness.ts` sobe o app com `--hidden` e dirige
tudo pelo MCP. Para UI, o harness precisa do que a análise C lista em "O que o harness precisa para
UI com Playwright". Resumo do que estes cenários supõem:

- **Build e lançamento.** `npm run build` gera `out/`. Lançar com
  `_electron.launch({ args: [ROOT, '--no-sandbox'], env, cwd: ROOT })`, **sem** `--hidden`: com ele a
  janela principal nunca dá `show()` e foco e visibilidade não são conferíveis. No CI, sob `xvfb-run`.
- **Isolamento igual ao do harness.** `HOME` temporário, `XDG_CONFIG_HOME`/`XDG_CACHE_HOME`/
  `XDG_DATA_HOME` dentro dele, `TICKTASK_USER_DATA=<tmp>/user-data`, `PAMIS_E2E_DIR=<tmp>`,
  `ELECTRON_DISABLE_SANDBOX=1`, `DBUS_SESSION_BUS_ADDRESS=unix:path=/nonexistent`, sem
  `XDG_SESSION_TYPE`, `XDG_CURRENT_DESKTOP` e `ELECTRON_RUN_AS_NODE`. `mcp-config.json` pré-gravado
  (`enabled`, porta livre, token) liga o MCP. Assim o teste não toca no app instalado, nos atalhos
  do GNOME nem nas notificações. `workers: 1`: porta do MCP e trava de instância são por pasta.
- **Claude Code falso.** `e2e/fake-claude.mjs` como `~/.local/bin/claude` do `HOME` temporário.
  Comandos no prompt: `PERGUNTAR confirmar|texto <q>`, `PERMISSAO`, `COMANDO_DESTRUTIVO`,
  `RODAR_WORKFLOW <id> <entrada>`, `DORMIR` (60 s), senão `ECO: <prompt>`.
  **Pré-requisito a conferir (H-1):** a central lê `claude:status` (`--version` e `auth status` com
  JSON `loggedIn`). O falso não trata esses argumentos. Se o estado sair "não encontrado" ou "sem
  login", **Rodar fica desligado em toda a tela** e metade destes cenários não roda. O falso
  precisa responder aos dois (versão e `{"loggedIn":true}`), e os cenários UI-WF-05 a 07 pedem
  variantes dele (sem binário, sem login).
- **Semear.** Sempre pelo MCP do app de teste (`callTool` de `e2e/mcp.mjs`): `manage_agents`,
  `manage_teams`, `write_workflow`, `create_task`, `update_task`, `run_workflow`, `workflow_runs`,
  `feed`. Formato dos argumentos: `workflow_guide` e `e2e/pergunta-casos.test.ts`. Edição do banco
  com o app parado: `sql()` do harness (ex.: vencer `expires_at`). Com o app aberto,
  `page.evaluate(() => window.api.…)` usa o preload real.
- **Janela principal.** `electronApp.firstWindow()` não garante a principal. As três janelas
  carregam o mesmo bundle: escolha pelo hash. Float é `#/float`, captura é `#/quick-capture`, a
  principal é a que sobra. Float e captura nascem sob demanda (`app.waitForEvent('window')`). Estes
  cenários só usam a principal; nenhum deve criar float (não há timer rodando) nem captura.
- **HashRouter.** Nunca `page.goto('/workflows')`: o bundle é `file://…/index.html#/rota`. Navegue
  pelo clique na sidebar, por `page.evaluate((r) => { location.hash = r }, '/workflows')` ou pelo
  `open_in_app` do MCP (evento real `app:navigate`). Um helper `goto(rota)` espera o título do
  header (`screenTitle`: "Workflows", "Workflow", "Times", "Time", "Agentes e Skills", "Agente",
  "Skill", "Feed").
- **Seletores.** `getByRole`/`getByLabel`/`getByText` com o texto pt-BR exato deste documento.
  Sidebar: `getByRole('navigation', { name: 'Navegação principal' })`. Nó do canvas:
  `aria-label` "`<Tipo>: <título>`" (ex.: "Agente: Revisar"); membro: "Líder: <cargo>" ou
  "Membro: <cargo>". Canvas: `role="application"`. Nunca mire classe `.ant-*` (guia §14).
  `data-testid` só onde este documento registra falta de papel acessível (ver "Achados de
  acessibilidade").
- **Largura.** As telas mudam em 768 px (`md`) e 1200 px (`xl`). Padrão dos cenários: 1440×900.
  Mude com `electronApp.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[i].setContentSize(w, h))`.
- **Diálogo nativo.** "Escolher pasta" (`workflow:pickDirectory`) abre `dialog.showOpenDialog` e
  trava o teste. Antes da ação, troque `dialog.showOpenDialog` por resposta fixa com
  `electronApp.evaluate`.
- **Falha de IPC de verdade.** Para os cenários de erro, troque o handler no main, sem mexer no
  renderer: `electronApp.evaluate(({ ipcMain }) => { ipcMain.removeHandler('workflow:list');
  ipcMain.handle('workflow:list', () => { throw new Error('falha e2e') }) })`. Guarde o original
  para o "Tentar de novo" passar. Canais desta área: `workflow:*`, `workflowRun:*`, `agent:*`,
  `skill:*`, `team:*`, `member:*`, `teamEntry:*`, `claude:*`, `feed:*`.
- **Área de transferência.** `electronApp.evaluate(({ clipboard }) => clipboard.readText())`.
- **Preferências.** `localStorage` é do `userData` temporário. Tema `ticktask:theme`, densidade
  `ticktask:density`, visão `ticktask:workflows-view` (padrão Tabela) e `ticktask:teams-view`
  (padrão Cards). Troque pela interface (menu de aparência do header) quando o cenário é sobre a
  troca; por `page.evaluate` + recarga quando é só preparo.
- **Esperas.** Nada de `waitForTimeout`. Espere o estado na tela (`expect(locator).toHaveText`) ou
  no MCP (`until` do harness). Autosave do editor: 1,5 s; do agente e da skill: 400 ms; espere o
  indicador "Salvo".
- **Encerrar.** `electronApp.close()` (passa pelo `before-quit`); `SIGKILL` só nos casos de crash.

### O que evitar

- **Screenshot não prova visual.** Layout, cor, contraste e "ficou bonito" são validação do
  usuário no app rodando (regra do projeto). O Playwright confere comportamento e estado. Onde o
  cenário diz "sem vazar", o teste mede geometria (`scrollWidth <= clientWidth` do contêiner, caixa
  do texto dentro da caixa do card) e existência da dica; o usuário confirma o resto. Esses
  cenários levam a marca **[visual: usuário]**.
- **Teste manipulado.** Não troque resposta de IPC por dado inventado para o teste passar, não
  semeie pelo banco o que a tela deveria ter gravado, não aumente timeout para esconder evento que
  não chegou. Cenário marcado "expõe" deve falhar hoje: registre com `test.fail()` e o id do
  achado, sem afrouxar a espera.
- Não rode contra `~/.config/ticktask` nem `ticktask-dev`. Não copie `notion-config.json`.
- Não dependa da ordem das janelas, de classe interna do antd nem de texto de `title` nativo.

### Sementes usadas (via MCP)

| Id | O que cria |
| --- | --- |
| S-AG | Agente "Revisor E2E" (`manage_agents`, `kind: agent`, com `instructions`) |
| S-SK | Skill "checar-lint" com corpo, vinculada ao S-AG |
| S-TIME | Time "Squad E2E" com Líder "Tech Lead" e Membro "Engenheiro" abaixo dele, os dois com S-AG |
| S-WF-ECO | Workflow global "Eco": Início → Agente (S-AG, prompt `{{entrada}}`) → Fim ok |
| S-WF-DORMIR | Igual ao Eco, prompt `DORMIR` (segura o passo rodando) |
| S-WF-PERG | Início → Pergunta (confirmar, "Publicar agora?") → Sim: Fim ok / Não: Fim falhou |
| S-WF-TEXTO | Início → Pergunta (texto, "Qual o título?") → Agente (prompt `{{anterior}}`) → Fim |
| S-WF-PERM | Workflow restrito: Início → Agente (prompt `PERMISSAO`) → Fim |
| S-WF-DESTR | Início → Agente (prompt `COMANDO_DESTRUTIVO`) → Fim |
| S-WF-LACO | Agente → Condição que sempre volta ao Agente, limite de voltas 1 (pausa no limite) |
| S-WF-TIME | Workflow do S-TIME com nó Membro "Engenheiro", ligado na entrada do time |
| S-TASK | Tarefa "Tarefa E2E" em `proximas` |

---

## Navegação e shell

### UI-WF-01 — Sidebar leva às quatro telas e marca o item certo

- **Regra:** `navigation.ts` (`NAV_GROUPS`, `navKeyFor`, `screenTitle`); docs 18 e 19, "Sidebar".
- **Dados:** S-TIME, S-WF-ECO, S-AG.
- **Passos:** na navegação "Navegação principal", clicar em Times, Workflows, Agentes e Skills e
  Feed, nessa ordem. Depois abrir um workflow, um time e um agente pela lista.
- **Espera:** grupo "Automação" tem Times acima de Workflows e depois Agentes e Skills; Feed fica
  no rodapé. O título do header vira "Times", "Workflows", "Agentes e Skills", "Feed"; nas telas de
  item vira "Time", "Workflow", "Agente" e o item da sidebar continua marcado (Times, Workflows,
  Agentes e Skills).
- **Prioridade:** P0.

### UI-WF-02 — Rotas antigas de agente e skill redirecionam com a query

- **Regra:** doc 18, "Agente e skill" (`CatalogRedirect`).
- **Dados:** S-AG.
- **Passos:** `location.hash = '/workflows/agents/<id>?team=global'`.
- **Espera:** a rota vira `/catalog/agents/<id>?team=global`, a tela do agente abre com o nome
  "Revisor E2E".
- **Prioridade:** P2.

### UI-WF-03 — Rota desconhecida não deixa o miolo vazio

- **Regra:** APP-26 (sem rota `*` em `App.tsx`); guia §10 ("Tela de erro inexistente" → `Result`).
- **Dados:** item do Feed publicado pelo MCP com `route: '/nao-existe'`.
- **Passos:** abrir o Feed, clicar no item; e também `location.hash = '/workflows/runs/abc'`.
- **Espera:** a tela mostra um aviso com caminho de volta (um `Result` ou "não encontrado"), nunca
  o shell com o conteúdo em branco. Em `/workflows/runs/abc`: "Esta execução não existe mais.
  Execuções terminadas ficam 7 dias." ou equivalente.
- **Prioridade:** P1. **Expõe APP-26** (rota inexistente mostra o shell vazio).

### UI-WF-04 — Paleta Ctrl+K abre telas e execuções

- **Regra:** doc 18, "Barra de status e paleta"; doc 19, "Paleta e sidebar"; guia §11 (atalho).
- **Dados:** S-TIME; uma execução do S-WF-DORMIR rodando.
- **Passos:** `Ctrl+K`, digitar "Workflows", Enter. `Ctrl+K`, digitar "Squad", escolher "Time Squad
  E2E · fila". `Ctrl+K`, digitar "Execução", escolher "Execução #<id> · Dormir".
- **Espera:** cada escolha abre a tela certa (`/workflows`, `/teams/<id>?tab=fila`,
  `/workflows/runs/<id>`), só com teclado. O foco volta para a página depois de fechar a paleta.
- **Prioridade:** P1.

## Central de Workflows

### UI-WF-05 — Lista vazia convida a criar

- **Regra:** doc 18, "Aba Workflows" (vazio); guia §11 (estado vazio diz o próximo passo).
- **Dados:** banco novo.
- **Passos:** abrir `/workflows`.
- **Espera:** estado vazio com o convite para montar um workflow ou pedir pelo MCP; botão "Novo
  workflow" visível e habilitado; nenhuma tabela vazia com cabeçalho solto; a aba Execuções mostra
  "Nenhuma execução nos últimos 7 dias.".
- **Prioridade:** P0.

### UI-WF-06 — Claude Code não encontrado desliga Rodar e diz o motivo

- **Regra:** doc 18, "Topo" (`ClaudeStatusAlert`): "Sem binário ou sem login, Rodar fica
  desabilitado em toda a tela, com o motivo na dica".
- **Dados:** `HOME` sem o `claude` falso; S-WF-ECO.
- **Passos:** abrir `/workflows`; passar o mouse (ou focar) em "Rodar Eco"; abrir `⋯`; abrir o
  workflow.
- **Espera:** alerta "Claude Code não encontrado" com o comando de instalação, "Como instalar",
  "Procurar o binário…" e "Procurar de novo". "Rodar Eco" desabilitado com o motivo na dica;
  "Rodar…" do menu desabilitado; no editor, Rodar também. "Procurar de novo" mostra
  `message` "Claude Code ainda não encontrado.".
- **Prioridade:** P0.

### UI-WF-07 — Sem login: alerta com comando para copiar

- **Regra:** doc 18, "Topo".
- **Dados:** falso respondendo `--version` e `auth status` com `loggedIn: false`.
- **Passos:** abrir `/workflows`; clicar "Copiar comando" no alerta "Claude Code sem login".
- **Espera:** `message` "Copiado: claude auth login"; a área de transferência tem esse texto; Rodar
  desabilitado. Trocar o falso para logado e clicar no botão Claude Code → "Verificar de novo":
  o alerta some e Rodar habilita sem recarregar a tela.
- **Prioridade:** P1.

### UI-WF-08 — MCP desligado avisa e leva às Configurações

- **Regra:** doc 18, "Topo" (MCP desligado: "Ligar o MCP").
- **Dados:** semear tudo, depois desligar o MCP por Configurações → Servidor MCP (pela tela).
- **Passos:** abrir `/workflows`; clicar "Ligar o MCP".
- **Espera:** alerta "Servidor MCP desligado"; o clique abre Configurações na seção do MCP; Rodar
  continua habilitado (o alerta avisa, não impede).
- **Prioridade:** P2.

### UI-WF-09 — Lista cheia: busca, visão e filtros

- **Regra:** doc 18, "Topo" e "Aba Workflows" (`filterWorkflows`, `ticktask:workflows-view`).
- **Dados:** S-WF-ECO (global), S-WF-TIME (do time), mais um workflow com projeto.
- **Passos:** digitar "eco" em "Buscar workflows"; limpar; escolher "Squad E2E" no seletor "Time";
  escolher "Global"; alternar "Visualização" para Cards; recarregar a janela.
- **Espera:** a busca deixa só "Eco"; com o time, aparecem os do time e os globais; com "Global",
  só os sem time; o seletor "Projeto" existe porque há workflow com projeto. Cards continua
  escolhido depois da recarga. Busca sem resultado: "Nenhum workflow com essa busca." e "Limpar
  filtros", que devolve a lista.
- **Prioridade:** P1.

### UI-WF-10 — Coluna Gatilho e selo Entrada do time

- **Regra:** doc 18, "Aba Workflows" (Gatilho, selo `ArrowDownToLine`); guia §14 (estado nunca só
  com cor).
- **Dados:** S-WF-ECO (manual), S-WF-TIME (na entrada), um com "Pela task", um com agenda desligada.
- **Passos:** abrir a tabela; focar o selo do S-WF-TIME.
- **Espera:** textos "Manual", "Tarefa recebida", "Pela task" e a agenda com "· pausada"; o selo
  "Entrada do time" tem dica "1º na entrada do time Squad E2E, …. Roda quando o time recebe uma
  tarefa.". Cada gatilho tem ícone e texto.
- **Prioridade:** P2.

### UI-WF-11 — Novo workflow cria e abre o editor

- **Regra:** doc 18 ("Novo workflow, que cria um workflow vazio e abre `/workflows/:id`").
- **Dados:** nenhum.
- **Passos:** clicar "Novo workflow".
- **Espera:** rota `/workflows/<id>`; canvas só com o nó "Início: …" e o texto "Arraste um nó da
  paleta para o canvas e ligue o Início a ele"; campo "Nome do workflow" com placeholder "Workflow
  sem nome". `list_workflows` pelo MCP devolve o novo.
- **Prioridade:** P0.

### UI-WF-12 — Duplicar, pausar agenda e excluir pelo menu

- **Regra:** doc 18, menu `⋯`; guia §11 (confirmação destrutiva cita o que é afetado).
- **Dados:** workflow "Diário" com agenda ligada e uma execução encerrada; S-TASK com esse workflow.
- **Passos:** `⋯` ("Mais ações de Diário") → Duplicar. `⋯` → Pausar agenda. `⋯` → Excluir… →
  ler o modal → Excluir.
- **Espera:** `message` "Cópia criada: …" e a cópia nasce sem agenda ativa (Gatilho sem agenda
  ligada). Depois de pausar, o gatilho mostra "· pausada". O modal "Excluir o workflow Diário?" diz
  que o histórico de execuções sai junto e que as tasks ficam sem workflow; botões Excluir e
  Cancelar. Depois: "Workflow excluído.", a linha some, a aba Execuções não lista as dele e a
  S-TASK fica sem workflow (`get_task`).
- **Prioridade:** P0.

### UI-WF-13 — Excluir workflow com execução ativa é recusado na tela

- **Regra:** CLAUDE.md, "Exclusão" ("Workflow com execução ativa é recusado").
- **Dados:** S-WF-DORMIR com uma execução rodando.
- **Passos:** `⋯` → Excluir… → Excluir.
- **Espera:** `message` de erro começando com "Não consegui excluir:" e o motivo do main (execução
  ativa); a linha continua na lista e a execução segue "Rodando".
- **Prioridade:** P0.

### UI-WF-14 — Clique direito no card abre o mesmo menu

- **Regra:** doc 18 ("`⋯` (e clique direito no card)"); guia §11 (ação do hover também por menu de
  contexto e teclado).
- **Dados:** S-WF-ECO; visão Cards.
- **Passos:** clique direito no card; fechar com Esc; chegar ao `⋯` com Tab e abrir com Enter.
- **Espera:** os dois menus têm Abrir, Rodar…, Duplicar, Excluir… (sem Pausar/Retomar agenda,
  porque não há agenda). Esc fecha e devolve o foco ao botão.
- **Prioridade:** P2.

### UI-WF-15 — Falha ao listar não derruba a central

- **Regra:** doc 18 ("A aba fica num `RegionBoundary` próprio: um erro ao listar não derruba a
  central"); guia §10.
- **Dados:** S-WF-ECO; handler `workflowRun:list` trocado por um que lança.
- **Passos:** abrir `/workflows?tab=runs`; depois restaurar o handler e usar a ação de tentar de
  novo da região.
- **Espera:** a aba Execuções mostra o erro com ação de recuperar; cabeçalho, sidebar e a aba
  Workflows continuam usáveis. Depois da restauração, a lista carrega sem recarregar a janela.
- **Prioridade:** P1.

### UI-WF-16 — Abas viram Select na janela estreita

- **Regra:** doc 18, "Abas" (abaixo de `md` viram `Select`; só cards); guia §8 (larguras).
- **Dados:** S-WF-ECO.
- **Passos:** janela em 600×800; abrir `/workflows`; trocar de aba pelo seletor "Aba".
- **Espera:** existe um combobox "Aba" com Workflows e Execuções; a lista está em cards; "Agentes e
  Skills" é botão só de ícone, com `aria-label` "Agentes e Skills"; a página não tem rolagem
  horizontal (`document.documentElement.scrollWidth <= clientWidth`).
- **Prioridade:** P2. **[visual: usuário]**

### UI-WF-94 — Nome do workflow pelo teclado

- **Regra:** doc 18, "Card" (nome é `Typography.Link` com reticências e dica; `Tab` chega nele e
  `Enter` abre).
- **Dados:** S-WF-ECO.
- **Passos:** em Cards e em Tabela, levar o foco ao link "Eco"; `Enter`.
- **Espera:** a dica com o nome inteiro abre no foco, nas duas visões; `Enter` abre
  `/workflows/<id>`. O anel de foco inteiro, sem corte, é conferido pelo usuário.
- **Prioridade:** P1. **[visual: usuário]**

## Modal Rodar

### UI-WF-20 — Rodar pela central abre a execução

- **Regra:** doc 18, "Modal Rodar" ("A execução criada abre em `/workflows/runs/:id`").
- **Dados:** S-WF-ECO.
- **Passos:** clicar "Rodar Eco"; digitar "olá" em Entrada; clicar Rodar.
- **Espera:** modal com título "Rodar Eco", campos Entrada e o resumo Pasta, Modelo, Permissão,
  Limites; sem campo Task (gatilho "Pela task" desligado). Depois: `message` "Execução #<id> de Eco
  disparada." e a rota `/workflows/runs/<id>`. Pelo MCP, `workflow_runs get` tem `input: "olá"` e
  origem manual; o `calls.jsonl` do falso tem o prompt "olá".
- **Prioridade:** P0.

### UI-WF-21 — Ctrl+Enter roda e o foco começa na Entrada

- **Regra:** doc 18 ("`Ctrl+Enter` roda"); guia §11 (atalho no tooltip).
- **Dados:** S-WF-ECO.
- **Passos:** abrir o modal pelo teclado (Tab até "Rodar Eco", Enter); digitar; `Ctrl+Enter`.
- **Espera:** o foco inicial está no campo Entrada; a execução é criada; Esc (em outra tentativa)
  fecha o modal sem criar execução e devolve o foco ao botão de origem.
- **Prioridade:** P1.

### UI-WF-22 — Segunda execução entra na fila

- **Regra:** CLAUDE.md, "Filas" (uma por workflow fora de time); doc 18 (botão vira "Pôr na fila").
- **Dados:** S-WF-DORMIR com uma execução rodando.
- **Passos:** abrir Rodar de novo; ler o aviso; clicar "Pôr na fila".
- **Espera:** aviso "Já há uma execução de Dormir em andamento (#<id>, rodando)" e "Uma execução
  por workflow de cada vez: esta entra na fila e começa quando a outra terminar."; botão "Pôr na
  fila"; `message` "Execução #<id> na fila: Dormir já tem uma em andamento."; a execução nova abre
  com o estado "Na fila" e o aviso de por quem espera. Cancelar a primeira faz a segunda virar
  "Rodando" sem recarregar.
- **Prioridade:** P0.

### UI-WF-23 — Acesso total exige marcar a caixa a cada vez

- **Regra:** doc 18 ("exige marcar … a cada vez"); guia §11 (confirmação de acesso total).
- **Dados:** workflow "Total" com permissão Acesso total e pasta de trabalho temporária válida.
- **Passos:** abrir Rodar; tentar Rodar sem marcar; marcar "Entendo e quero rodar com acesso
  total"; Rodar; voltar e abrir o modal outra vez.
- **Espera:** aviso "Acesso total à máquina"; o primário fica desligado até marcar; na segunda
  abertura a caixa vem desmarcada. O argv do falso tem `--dangerously-skip-permissions`.
- **Prioridade:** P0.

### UI-WF-24 — Pasta protegida falha antes de lançar o Claude Code

- **Regra:** CLAUDE.md, "Pasta real da execução" (`runDirRefusal`): sem pasta, a pessoal só é
  recusada com acesso total.
- **Dados:** workflow com Acesso total e sem pasta (nem projeto, nem time).
- **Passos:** Rodar, marcar a caixa, Rodar.
- **Espera:** a execução abre em "Falhou" com o motivo da pasta no aviso; nenhum passo com log do
  Claude Code; o `calls.jsonl` não ganha linha nova. O mesmo workflow em Restrita roda na pasta
  pessoal e conclui.
- **Prioridade:** P1.

### UI-WF-25 — Workflow de time só libera Rodar depois de carregar o time

- **Regra:** doc 18 ("com time, Rodar só libera depois de carregá-lo"; aviso "Não foi possível
  carregar o time deste workflow").
- **Dados:** S-WF-TIME; handler `team:get` trocado por um que lança.
- **Passos:** abrir Rodar do S-WF-TIME.
- **Espera:** alerta "Não foi possível carregar o time deste workflow" com "Sem ele não dá para
  saber a permissão herdada. Feche e abra de novo."; primário desligado. Com o handler restaurado,
  fechar e abrir de novo libera Rodar e o resumo mostra a permissão e o modelo herdados do time.
- **Prioridade:** P1.

### UI-WF-26 — Rodar pela tarefa leva a task escolhida

- **Regra:** doc 02 ("Rodar workflow"); doc 18 (aberto a partir de uma tarefa, o modal mostra a
  task mesmo com "Pela task" desligado); CLAUDE.md (`workflows.by_task`).
- **Dados:** S-TASK; S-WF-ECO com "Pela task" ligado; outro workflow com "Pela task" desligado.
- **Passos:** abrir `/task/<id>`; clicar a seta "Escolher o workflow"; ler o menu "Rodar com esta
  tarefa"; escolher Eco; Rodar.
- **Espera:** o menu lista só os workflows com "Pela task"; o modal abre com a Task
  "#<id> Tarefa E2E" já escolhida; a execução criada mostra origem "Task" e a tarefa no cabeçalho;
  `workflow_runs get` tem o `task_id`. Em tarefa arquivada o botão "Rodar workflow" fica desligado.
- **Prioridade:** P0.

### UI-WF-27 — Campo Workflow da tarefa só oferece os "Pela task"

- **Regra:** CLAUDE.md, "Agenda" (`by_task` decide o campo Workflow da tarefa e o Rodar).
- **Dados:** como UI-WF-26.
- **Passos:** no detalhe da tarefa, abrir o campo Workflow; escolher Eco; clicar "Rodar workflow".
- **Espera:** o seletor lista Eco e não lista o outro; depois de escolher, o botão principal abre o
  modal direto com Eco e a tarefa; `get_task` mostra o workflow gravado. Desligar "Pela task" de Eco
  pelo MCP (`write_workflow`) tira o item do menu sem recarregar a tela da tarefa.
- **Prioridade:** P1.

## Editor de workflow

### UI-WF-30 — Adicionar nó pela paleta com teclado e mouse

- **Regra:** doc 18, "Paleta" (duplo clique ou Enter cria no centro; arrastar cria onde soltou).
- **Dados:** workflow novo; S-AG.
- **Passos:** focar "Buscar na paleta", digitar "Instrução", Tab até o item, Enter. Depois arrastar
  o agente "Revisor E2E" da paleta para o canvas.
- **Espera:** surgem os nós "Instrução: Instrução" e "Agente: …" (com "Revisor E2E" no cartão); o
  nó novo fica selecionado e o painel "Propriedades" mostra o formulário dele; o indicador passa
  por "Não salvo" → "Salvando…" → "Salvo". `list_workflows`/`workflow get` pelo MCP mostra os nós
  no grafo.
- **Prioridade:** P0.

### UI-WF-31 — Ligar nós e ver a recusa com o motivo

- **Regra:** doc 18, "Canvas" (`canConnect`: "recusada, diz o motivo").
- **Dados:** workflow com Início, Agente e Fim, sem ligações.
- **Passos:** arrastar da alça de saída do Início até o Agente; do Agente até o Fim. Depois tentar
  arrastar da saída do Fim (não tem) e do Agente de volta ao Início.
- **Espera:** as duas ligações aparecem; a ligação para o Início é recusada com `message.warning`
  e o motivo; o grafo gravado tem duas arestas. Problemas fica sem erro.
- **Prioridade:** P0. Ver A11Y-01 (ligar não tem caminho por teclado).

### UI-WF-32 — Problemas lista o erro, leva ao nó e impede rodar

- **Regra:** doc 18, "Problemas" ("Erro impede rodar, aviso não"); CLAUDE.md (`write_workflow`
  valida com `validateWorkflowGraph`).
- **Dados:** workflow novo com um nó Agente sem agente escolhido e sem ligação.
- **Passos:** ler o botão Problemas; abrir; clicar no primeiro item; tentar Rodar (botão e
  `Ctrl+Enter`).
- **Espera:** o botão tem `aria-label` "Problemas: <contagem>" e fica em `danger`; o popover
  "Problemas" lista os erros; o clique seleciona o nó e abre as propriedades dele; o cartão do nó
  mostra o ícone com `aria-label` "Erro". Rodar não cria execução e mostra `message.warning` com o
  bloqueio. Escolher o agente e ligar os nós zera os erros e libera Rodar.
- **Prioridade:** P0.

### UI-WF-33 — Salvar: automático, Ctrl+S e ao sair

- **Regra:** doc 18, "Salvar" (`createSaveTracker`).
- **Dados:** S-WF-ECO aberto no editor.
- **Passos:** (a) mudar o título de um nó e esperar; (b) mudar de novo e apertar `Ctrl+S` na hora;
  (c) mudar de novo e clicar em Times na sidebar antes de 1,5 s.
- **Espera:** (a) "Salvo" depois de ~1,5 s; (b) "Salvo" logo em seguida; (c) a navegação acontece
  sem pergunta e, pelo MCP, o grafo tem a terceira mudança.
- **Prioridade:** P0.

### UI-WF-34 — Falha ao salvar fica visível e tenta de novo

- **Regra:** doc 18 ("Falha deixa Não salvo e tenta de novo na próxima mudança"; "Rodar recusa com
  a gravação falha").
- **Dados:** S-WF-ECO aberto; `workflow:update` trocado por um que lança.
- **Passos:** mudar um título; esperar; clicar Rodar; restaurar o handler; mudar outro campo.
- **Espera:** o indicador fica em "Não salvo" (não volta para "Salvo"); Rodar recusa com mensagem
  e não cria execução; depois da restauração a mudança seguinte grava tudo e o indicador vira
  "Salvo". O grafo no MCP tem as duas mudanças.
- **Prioridade:** P0.

### UI-WF-35 — Pasta protegida mostra o erro do autosave

- **Regra:** CLAUDE.md, "Pasta protegida"; doc 18 ("Não consegui salvar: Pasta protegida…").
- **Dados:** S-WF-ECO.
- **Passos:** Opções → Geral → Pasta de trabalho: digitar `~/.ssh`; sair do campo.
- **Espera:** mensagem começando com "Não consegui salvar: Pasta protegida"; indicador "Não
  salvo"; pelo MCP a pasta do workflow continua a anterior. Trocar por uma pasta temporária válida
  grava.
- **Prioridade:** P1.

### UI-WF-36 — Mudança de fora sem edição pendente recarrega sozinha

- **Regra:** doc 18, "Mudança de fora" (`workflows:refresh`, `remoteDecision`).
- **Dados:** S-WF-ECO aberto, indicador "Salvo".
- **Passos:** pelo MCP, `write_workflow` renomeando o workflow para "Eco 2" e acrescentando um nó
  Instrução.
- **Espera:** sem tocar na tela, o campo "Nome do workflow" vira "Eco 2" e o nó "Instrução: …"
  aparece; nenhum aviso; nenhuma recarga da janela (um marcador posto em `window` antes continua lá).
- **Prioridade:** P0.

### UI-WF-37 — Mudança de fora com edição pendente pede a escolha

- **Regra:** doc 18, "Mudança de fora"; guia §8 (aviso "Este workflow mudou fora desta tela e você
  tem mudanças não salvas.").
- **Dados:** S-WF-ECO aberto.
- **Passos:** digitar no título de um nó e, antes do autosave, mandar `write_workflow` pelo MCP.
  Ler o aviso. Clicar Rodar. Depois "Manter as minhas". Repetir o cenário e escolher "Carregar a
  versão nova".
- **Espera:** `Alert` de aviso com "Manter as minhas" e "Carregar a versão nova"; a tela para de
  gravar (o MCP não vê a edição local); Rodar mostra "Escolha entre manter as suas mudanças ou
  carregar a nova." e não cria execução. "Manter as minhas" grava por cima (o MCP passa a ver o
  título local); "Carregar a versão nova" descarta o título local e mostra o do MCP.
- **Prioridade:** P0.

### UI-WF-38 — Sair com o aviso aberto pergunta "Sair sem salvar?"

- **Regra:** doc 18 (`useLeaveGuard`); guia §11 ("Sair com mudança não salva").
- **Dados:** estado do UI-WF-37 com o aviso aberto.
- **Passos:** clicar em Times na sidebar; ler o modal; Enter; clicar o voltar do cabeçalho;
  escolher Descartar. Em outra rodada, tentar sair por `Ctrl+K` → "Ir para Times" e por
  `history.back()`.
- **Espera:** modal "Sair sem salvar?" com Ficar e Descartar; o foco inicial está em Ficar (Enter
  mantém a tela e a edição); Descartar sai sem gravar (o MCP não vê a edição). Os quatro caminhos
  de saída perguntam. Sem o aviso aberto, sair nunca pergunta.
- **Prioridade:** P1.

### UI-WF-39 — Workflow excluído por fora e falha de leitura

- **Regra:** doc 18 ("Este workflow não existe mais"; "Não deu para carregar o workflow" com
  Tentar de novo).
- **Dados:** S-WF-ECO aberto.
- **Passos:** (a) excluir o workflow pelo MCP (com `confirm_token`); (b) em outro workflow, trocar
  `workflow:get` por um que lança e abrir a rota; restaurar e clicar "Tentar de novo".
- **Espera:** (a) a tela mostra "Este workflow não existe mais." com caminho de volta, sem
  travar; (b) "Não deu para carregar o workflow" e, depois de "Tentar de novo", o editor abre.
- **Prioridade:** P1.

### UI-WF-40 — Desfazer e refazer só do canvas

- **Regra:** doc 18, "Desfazer" (até 50 passos; nome e Opções ficam fora; a pilha é da tela).
- **Dados:** S-WF-ECO aberto.
- **Passos:** criar um nó; mudar o nome do workflow; `Ctrl+Z`; `Ctrl+Shift+Z`; sair e voltar;
  olhar os botões.
- **Espera:** `Ctrl+Z` tira o nó e mantém o nome novo; `Ctrl+Shift+Z` devolve o nó; os botões
  "Desfazer" e "Refazer" habilitam e desabilitam junto; depois de sair e voltar, "Desfazer" está
  desabilitado. Com o foco num campo de texto, `Ctrl+Z` desfaz o texto, não o grafo.
- **Prioridade:** P1.

### UI-WF-41 — Atalhos de seleção, cópia e apagar; o Início fica

- **Regra:** doc 18, "Atalhos" e "Seleção, copiar e colar".
- **Dados:** workflow com Início, dois Agentes ligados e Fim.
- **Passos:** `Ctrl+A`; ler o painel; `Ctrl+C`; `Ctrl+V`; `Ctrl+D`; `Ctrl+A`, `Delete`; `Esc`.
- **Espera:** painel "4 nós selecionados" com Duplicar e Apagar; `message` "3 nós copiados" (o
  Início nunca é copiado); os colados têm ids novos e as ligações entre eles; o duplicado leva
  "(cópia)" no título; depois do `Delete` sobra só "Início: …" e a mensagem "O Início nasce com o
  workflow e não pode ser apagado."; `Esc` limpa a seleção.
- **Prioridade:** P1.

### UI-WF-42 — Navegar pelos nós com Tab, Enter e setas

- **Regra:** doc 18, "Atalhos" ("`Tab` passa pelos nós, `Enter` seleciona o nó com foco e as setas
  movem o selecionado"); guia §11 (anel de foco).
- **Dados:** workflow com três nós.
- **Passos:** Tab até o canvas; Tab pelos nós; Enter num deles; seta para a direita três vezes.
- **Espera:** o foco passa por elementos com `aria-label` "<Tipo>: <título>"; Enter abre as
  propriedades daquele nó; a posição gravada do nó aumenta em x (grade de 16 px); o foco nunca
  fica preso no canvas (Tab segue para as propriedades).
- **Prioridade:** P1. **[visual: usuário]** para o anel de foco.

### UI-WF-43 — Nó Pergunta: tipo de resposta, prazo e saídas

- **Regra:** doc 18, "Propriedades" (`setQuestionAsk`); CLAUDE.md, "Aguardando resposta".
- **Dados:** workflow novo.
- **Passos:** criar o nó Pergunta; ler o alerta; escrever a pergunta; ligar Sim e Não a dois Fins;
  trocar "Tipo de resposta" para Texto; voltar para "Confirmar ou negar"; escolher Prazo "1 hora".
- **Espera:** alerta "A execução para e pergunta a você"; com a pergunta vazia o cartão diz "Sem
  pergunta"; em confirmar há saídas Sim e Não com rótulo na ligação; trocar para Texto apaga a
  ligação Não e a Sim vira a única; voltar põe as saídas em Sim; o cartão mostra "Expira em …" e,
  sem prazo, "Sem prazo: espera você".
- **Prioridade:** P1.

### UI-WF-97 — Nó de trabalho: esforço, limite de turnos e sugestão de modelo

- **Regra:** doc 18, "Propriedades" (Esforço, Limite de turnos, sugestão de modelo); ADR 0003,
  "Esforço e limite de turnos".
- **Dados:** workflow com um nó Instrução "Resumo" que pede para resumir o diff.
- **Passos:** selecionar o nó; escolher Esforço Baixo; pôr 12 em Limite de turnos; clicar "Usar"
  na sugestão; voltar Esforço para Padrão e apagar o limite.
- **Espera:** a dica do Esforço muda com a escolha; o limite vazio diz "Vazio, sem limite." e,
  preenchido, "No limite, o passo para e conta como falhou."; o cartão mostra "Esforço baixo · até
  12 turnos"; a sugestão "Para coleta e resumo, sugerimos Haiku 5.5" some depois de "Usar", e o nó
  grava `claude-haiku-5-5`; Padrão e limite vazio gravam `null` e a linha some do cartão.
- **Prioridade:** P1.

### UI-WF-98 — Nó de trabalho: formato da saída em texto curto ou JSON com campos

- **Regra:** doc 18, "Propriedades" (Formato da saída); ADR 0003, "Formato da saída".
- **Dados:** workflow com um nó Instrução "Revisão".
- **Passos:** selecionar o nó; trocar Formato da saída para JSON; adicionar um campo, escrever
  "Falhas" e depois "falhas"; escolher o tipo Número; tirar o campo "resumo"; voltar para Texto
  curto.
- **Espera:** a dica muda com o formato; o caminho `passos/p1-<passo>.md` aparece nos dois; o JSON nasce
  com o campo `resumo` (Texto), que não pode sair enquanto é o único; nome inválido mostra a regra
  do nome e some ao corrigir; o nó grava `output` com os campos e tipos; o cartão mostra "Saída
  JSON" só no JSON.
- **Prioridade:** P1.

### UI-WF-99 — Apoios do passo: três interruptores nas Opções do workflow

- **Regra:** doc 18, "Opções" (Execução); ADR 0003, "Chaves dos apoios do passo".
- **Dados:** workflow com um nó Agente.
- **Passos:** abrir Opções; desligar Agentes de apoio da Pamis, Ferramentas prontas e Saída curta;
  fechar; reabrir o editor e as Opções; selecionar o nó.
- **Espera:** os três nascem ligados; desligar grava `helper_agents`, `step_toolset` e `short_output`
  em `false` sem mexer no Passo enxuto e fica assim ao reabrir; o Formato da saída do nó diz "Texto" e
  "A resposta inteira vai para o próximo passo.", sem a linha do arquivo.
- **Prioridade:** P1.

### UI-WF-101 — Passo parado no limite de turnos: Retomar passo

- **Regra:** doc 18, "Passo no limite de turnos"; ADR 0003, "Limite de turnos do time e retomada".
- **Dados:** workflow com um nó Agente "Revisar", limite de 40 turnos, que para no limite.
- **Passos:** abrir a execução em Falhou; clicar "Retomar passo" no aviso; abrir o log do passo.
- **Espera:** a lista diz "limite de turnos" e o detalhe, "Parou no limite de 40 turnos"; o aviso tem
  Retomar passo, Ver nó e Copiar comando, e o passo não tem o botão; a execução termina Concluída no mesmo
  passo e o log mostra "Você retomou o passo. …". Falha por outro motivo não mostra Retomar passo.
- **Prioridade:** P1.

### UI-WF-44 — Laço pela Condição nasce com "até 3×" e limite editável

- **Regra:** doc 18, "Canvas" (laço tracejado "até 3×"; limite 1 a 10).
- **Dados:** Início → Agente → Condição → Fim.
- **Passos:** ligar a outra saída da Condição de volta ao Agente; selecionar a ligação; mudar
  "Limite de voltas" para 1; tentar 11.
- **Espera:** `message.info` do laço criado; a ligação mostra "até 3×" e depois "até 1×"; o campo
  não aceita valor fora de 1 a 10; o grafo gravado tem o limite 1.
- **Prioridade:** P1.

### UI-WF-45 — Religar pela alça e pelo campo Destino; trava de edição

- **Regra:** doc 18, "Religar" e "Travar".
- **Dados:** Início → Agente A → Fim, e um Agente B solto.
- **Passos:** selecionar a ligação Início→A; no painel, trocar Destino para B; conferir as opções
  desabilitadas; clicar "Travar edição"; tentar mudar o Destino e arrastar um nó.
- **Espera:** a ligação passa a chegar em B (mesmo id no grafo); opções que recusam ficam
  desabilitadas com o motivo; com a trava, o botão vira "Destravar edição" (`aria-pressed`), o
  rodapé diz "Edição travada", o campo Destino fica desligado com a dica "Edição travada: destrave
  o canvas para mudar o destino." e o nó não muda de posição.
- **Prioridade:** P2.

### UI-WF-46 — Opções: acesso total pede confirmação sem botão danger

- **Regra:** doc 18, "Opções" → Permissões; guia §11 ("Confirmação de acesso total").
- **Dados:** S-WF-ECO aberto.
- **Passos:** Opções → Permissões → "Acesso total"; ler o modal; "Manter restrita"; repetir e
  escolher "Dar acesso total".
- **Espera:** modal "Dar acesso total a este workflow?" com "Dar acesso total" e "Manter restrita";
  manter deixa "Restrita (padrão)" marcada; confirmar mostra o aviso "Este workflow roda com acesso
  total" na gaveta, o selo "Acesso total" no cabeçalho do editor e a lista de Ferramentas
  permitidas some, com a linha "Com acesso total, o passo não pede permissão…".
- **Prioridade:** P1.

### UI-WF-47 — Ferramentas permitidas: adicionar, erro e remover

- **Regra:** CLAUDE.md, "Permissão de ferramenta" (`normalizeAllowedTools`, zod recusa `-` e
  repetida); doc 18, "Ferramentas permitidas".
- **Dados:** S-WF-PERM aberto, lista vazia.
- **Passos:** Opções → Permissões; ler o vazio; em "Nova regra" digitar `Bash(npm run lint:*)` e
  Enter; digitar a mesma de novo; digitar `-Bash`; remover a regra por "Remover Bash(npm run
  lint:*)".
- **Espera:** vazio "Nenhuma ainda…"; a regra entra numa linha em mono, sem origem; a repetida e a
  com `-` mostram o erro abaixo do campo e não entram; remover mostra "Regra removida. Se um passo
  precisar dela, ele pede de novo no Feed." sem confirmação. Pelo MCP, `allowed_tools` acompanha
  cada passo depois do "Salvo".
- **Prioridade:** P1.

### UI-WF-48 — Gatilho: "Pela task" e agenda

- **Regra:** doc 18, "Opções" → Gatilho e "Início".
- **Dados:** S-WF-ECO aberto.
- **Passos:** Opções → Gatilho; ligar "Pode rodar pela task"; ligar "Agenda", escolher "Dias da
  semana", marcar dois dias e a hora; fechar; ler o nó Início; desligar a agenda; ir à central.
- **Espera:** o Início passa de "Manual" para "Manual ou pela task" e depois mostra a agenda; na
  central o gatilho mostra a agenda e, desligada, "· pausada" com o horário guardado (religar traz
  os mesmos dias e hora).
- **Prioridade:** P2.

### UI-WF-49 — Editor na janela estreita só mostra

- **Regra:** doc 18, "Larguras" (abaixo de 1200 px gavetas; abaixo de 768 px só leitura).
- **Dados:** S-WF-ECO.
- **Passos:** janela 1000×800: abrir "Paleta" e "Propriedades". Janela 700×800: tentar arrastar um
  nó e usar `Delete`.
- **Espera:** em 1000 px os botões "Paleta" e "Propriedades" abrem gavetas; em 700 px aparece o
  aviso "Para editar o canvas, use uma janela com pelo menos 768px. Aqui dá para ver, rodar e mudar
  as opções", o grafo não muda e Rodar e Opções continuam funcionando.
- **Prioridade:** P2. **[visual: usuário]**

### UI-WF-50 — Nome longo não vaza do cartão do nó nem do cabeçalho

- **Regra:** guia §8 ("Texto nunca vaza: … cortam com reticências e mostram o texto inteiro no
  tooltip").
- **Dados:** workflow, agente e nó com nome de 120 caracteres sem espaço e outro com 120 com
  espaços.
- **Passos:** abrir a central (tabela e cards), o editor e a execução; passar o mouse nos nomes.
- **Espera:** em cada lugar a caixa do texto fica dentro da caixa do card, célula ou nó
  (`getBoundingClientRect`), sem rolagem horizontal na página; a dica mostra o nome inteiro.
- **Prioridade:** P1. **[visual: usuário]**

## Execução

### UI-WF-60 — Acompanhar uma execução simples até Concluída

- **Regra:** doc 18, "Execução" (relê a cada `workflow:runEvent`); CLAUDE.md (`workflow:runEvent`).
- **Dados:** S-WF-ECO.
- **Passos:** rodar com a entrada "olá"; ficar na tela da execução sem tocar.
- **Espera:** cabeçalho "Execução #<id>", origem "Manual"; o estado passa por "Rodando" e chega a
  "Concluída" sozinho; a lista "Passos" ganha o passo do Agente com estado, duração e custo; o nó
  no canvas ("Canvas da execução #<id>, só leitura") leva o chip Ok. Abrir o passo: aba Log com o
  texto do falso, aba Prompt com "olá" (variável já trocada) e aba Saída com "ECO: olá". Depois de
  concluir aparecem "Rodar de novo" e "Abrir workflow".
- **Prioridade:** P0.

### UI-WF-61 — Cancelar uma execução rodando

- **Regra:** doc 18, "Cabeçalho" (Cancelar com confirmação); guia §11.
- **Dados:** S-WF-DORMIR rodando.
- **Passos:** clicar Cancelar; ler a confirmação; "Voltar"; Cancelar de novo; "Cancelar execução".
- **Espera:** confirmação "Cancelar a execução #<id>?" com "O passo em andamento é interrompido. O
  que já foi feito fica."; Voltar não muda nada; depois o estado vira "Cancelada", aparece o aviso
  "Execução cancelada" e o botão Cancelar some. O PID do falso (em `calls.jsonl`) não está mais
  vivo. A barra de status deixa de contar a execução.
- **Prioridade:** P0.

### UI-WF-62 — Pausada no limite do laço: continuar, sair e encerrar

- **Regra:** doc 18, "Avisos" (`workflowRun:resumeLoop`); CLAUDE.md, "Filas" (pausada segura a vez).
- **Dados:** S-WF-LACO.
- **Passos:** rodar; esperar "Pausada"; ler o aviso; pôr 2 em "Voltas a mais" e clicar "Continuar
  mais 2 voltas"; na pausa seguinte, clicar "Seguir por Sim/Não" (a outra saída). Em outra
  execução, "Encerrar".
- **Espera:** chip "Pausada" (ícone e texto) e, no nó, "Pausada no limite"; os passos mostram
  "volta N de M"; continuar devolve "Rodando" e roda mais duas voltas; seguir pela outra saída
  termina pelo Fim; Encerrar fecha a execução. Enquanto pausada, uma segunda execução do mesmo
  workflow fica "Na fila" dizendo por quem espera.
- **Prioridade:** P0.

### UI-WF-63 — Nó Pergunta (confirmar): responder pela execução

- **Regra:** CLAUDE.md, "Aguardando resposta" (`answerRun`: Sim/Não); doc 18, "Aguardando você".
- **Dados:** S-WF-PERG.
- **Passos:** rodar; esperar "Aguardando você"; ler o aviso; abrir o passo da Pergunta; clicar
  "Confirmar".
- **Espera:** aviso "Aguardando sua resposta desde <hora>: Publicar agora?" com Confirmar e Negar e
  a nota de que o app pode fechar; o log do passo diz "Pergunta enviada ao Feed às HH:MM, sem
  chamar o Claude Code." e "Esperando sua resposta. O app pode fechar…". Depois de Confirmar:
  `message` "Resposta enviada: a execução #<id> segue.", o aviso some, o passo mostra o ramo Sim e
  a execução termina "Concluída". Em outra execução, "Negar" termina em "Falhou" pelo Fim falhou.
  O `calls.jsonl` não tem chamada para o passo da Pergunta.
- **Prioridade:** P0.

### UI-WF-64 — Nó Pergunta (texto): a resposta vira `{{anterior}}`

- **Regra:** CLAUDE.md ("texto vira saída e `{{anterior}}`"); doc 20 (Texto: até 2.000 caracteres,
  "Ctrl+Enter envia", Responder desligado vazio).
- **Dados:** S-WF-TEXTO.
- **Passos:** rodar; no aviso, conferir "Responder" desligado; digitar "Relatório de julho" no
  campo "Responder: Qual o título?"; `Ctrl+Enter`.
- **Espera:** a execução segue; o passo do Agente tem, na aba Prompt, "Relatório de julho"; a
  Saída é "ECO: Relatório de julho". O campo recusa mais de 2.000 caracteres.
- **Prioridade:** P0.

### UI-WF-65 — Pergunta sobrevive ao app fechado

- **Regra:** CLAUDE.md ("a run aguardando sobrevive ao app fechado"; rodando/pausada viram falhou).
- **Dados:** S-WF-PERG aguardando; S-WF-DORMIR rodando.
- **Passos:** fechar o app (`electronApp.close()`), abrir de novo, ir à aba Execuções; abrir a
  execução da Pergunta e Confirmar.
- **Espera:** a da Pergunta continua "Aguardando você" com o aviso e os botões; a do Dormir aparece
  "Falhou"; depois de Confirmar, a primeira conclui. O contador da sidebar mostra 1 antes da
  resposta e some depois.
- **Prioridade:** P0.

### UI-WF-66 — Pedido de permissão: Permitir e Negar pela execução

- **Regra:** CLAUDE.md, "Permissão de ferramenta"; doc 18, "Pedido de permissão" e "Pergunta e
  permissão no log".
- **Dados:** S-WF-PERM (restrito, MCP ligado).
- **Passos:** rodar; esperar "Aguardando você"; ler o bloco; clicar "Permitir". Em outra execução,
  "Negar".
- **Espera:** item com título "<passo> quer usar Bash", bloco mono com `npm test`, a caixa "Sempre
  permitir `<regra>` neste workflow" desmarcada e os botões Permitir e Negar. O log do passo tem a
  linha "Bash está fora da lista do workflow: pediu sua permissão às HH:MM. O tempo esperando não
  conta no limite de N min do passo." e, depois, "Você permitiu." e "O passo seguiu.". A Saída do
  passo traz `"behavior":"allow"`. Em Negar: "Você negou." e `"behavior":"deny"`. Pelo MCP,
  `allowed_tools` do workflow continua vazio nos dois casos.
- **Prioridade:** P0.

### UI-WF-67 — "Sempre permitir" grava a regra e ela aparece nas Opções

- **Regra:** CLAUDE.md ("Sempre permitir grava a regra em `workflows.allowed_tools`", origem
  `{ run_id, feed_item_id, at }`); doc 18, "Ferramentas permitidas".
- **Dados:** S-WF-PERM.
- **Passos:** rodar; marcar a caixa "Sempre permitir"; ler a regra mostrada; "Permitir"; abrir o
  workflow → Opções → Permissões; clicar "Ver no Feed". Rodar o workflow de novo.
- **Espera:** o log diz "Você permitiu. (sempre neste workflow)"; em Ferramentas permitidas há a
  regra, em mono, com a origem ""Sempre permitir" na execução #<id>, hoje às HH:MM" e "Ver no Feed",
  que abre `/feed?id=<item>` com o item respondido. A segunda execução conclui sem pedir permissão
  e o argv do falso tem a regra em `--allowedTools`. A regra mostrada antes do clique é a mesma
  gravada.
- **Prioridade:** P0.

### UI-WF-68 — Regra do "Sempre permitir" não é mais larga que o comando

- **Regra:** WF-05 ("conferir se o cartão do Feed mostra a regra antes do clique"); CLAUDE.md,
  `permissionPrompt.ts`.
- **Dados:** variante do falso que pede `ask_permission` com `python3 tool.py` (comando novo no
  `fake-claude.mjs`).
- **Passos:** rodar; ler o texto da caixa "Sempre permitir".
- **Espera:** a regra mostrada cobre o comando pedido (`Bash(python3 tool.py)` ou equivalente
  restrito), não `Bash(python3:*)`.
- **Prioridade:** P1. **Expõe WF-05** (hoje a regra sai `Bash(python3:*)`).

### UI-WF-69 — Comando destrutivo pede toda vez, sem "Sempre permitir"

- **Regra:** CLAUDE.md, "Comando destrutivo" (item sem `permission_rule`); doc 18 e doc 20.
- **Dados:** S-WF-DESTR, em Restrita e, numa segunda rodada, em Acesso total.
- **Passos:** rodar; ler o aviso; "Permitir"; rodar de novo.
- **Espera:** o bloco mostra `git push --force origin main`; **não há** a caixa "Sempre permitir";
  no Feed a dica diz "Comando destrutivo pede a sua permissão a cada vez."; a segunda execução
  pergunta de novo; `allowed_tools` continua vazio. Vale também com Acesso total.
- **Prioridade:** P0.

### UI-WF-70 — Pergunta de membro iterativo e retomada por `--resume`

- **Regra:** CLAUDE.md, "Pergunta de passo vivo" e "Modo iterativo do membro"; doc 18 (nota "não
  conta no limite do passo e retoma por `--resume`").
- **Dados:** S-TIME com o Engenheiro em modo iterativo; workflow do time com nó Membro e prompt
  `PERGUNTAR texto Qual pasta?`. Segunda rodada com ` DESISTIR` e o arquivo `desistir` criado.
- **Passos:** rodar; responder "src" pelo aviso da execução. Na segunda rodada, criar `desistir`,
  esperar o processo sair e só então responder.
- **Espera:** primeira: o aviso cita que o tempo esperando não conta no limite e a retomada; o log
  tem "<cargo> perguntou às HH:MM: “Qual pasta?”", "Você respondeu: “src”." e "O passo seguiu.".
  Segunda: a execução continua "Aguardando você" com o processo morto; depois da resposta, o log
  diz "O passo retomou pela sessão <id> (--resume)." e o `calls.jsonl` tem a relançada com
  `--resume`. As duas terminam "Concluída".
- **Prioridade:** P0.

### UI-WF-71 — Execução nunca fica "Aguardando você" sem pergunta na tela

- **Regra:** WF-01; análise A, lacuna 12 ("run presa mostra ação de cancelar").
- **Dados:** comando novo no falso: desiste da chamada `ask_permission` e segue vivo alguns
  segundos. Responder a pergunta no Feed antes de o processo sair.
- **Passos:** rodar; responder pelo Feed no intervalo; voltar à execução e esperar o processo sair.
- **Espera:** a execução sai de "Aguardando você" (segue ou falha com motivo). Em nenhum momento
  estável a tela mostra o estado "Aguardando você" sem aviso de pergunta; se mostrar, Cancelar
  continua disponível e funciona.
- **Prioridade:** P0. **Expõe WF-01** (hoje a execução fica presa em aguardando, sem pergunta).

### UI-WF-72 — Duas permissões abertas do mesmo passo

- **Regra:** WF-04.
- **Dados:** comando novo no falso que abre dois `ask_permission` juntos.
- **Passos:** rodar; ver os dois pedidos no aviso; responder o primeiro.
- **Espera:** os dois pedidos aparecem; depois da primeira resposta a execução continua
  "Aguardando você" e o segundo pedido continua na tela até ser respondido.
- **Prioridade:** P1. **Expõe WF-04** (hoje passo e execução voltam para "Rodando" com pergunta
  aberta).

### UI-WF-73 — Sub-execução na Pergunta: pai espera, item leva à tela certa

- **Regra:** CLAUDE.md, "Sub-run na Pergunta" (#1188); doc 18 ("A Pergunta de uma sub-execução
  aparece na tela dela").
- **Dados:** S-TIME; membro com o S-WF-PERG entre os "Workflows que dispara"; workflow do time com
  nó Membro e prompt `RODAR_WORKFLOW <id do S-WF-PERG> x`.
- **Passos:** rodar o pai; abrir a execução pai; seguir a sub-execução pela lista de passos
  ("Sub-execução #<id>, …. Abrir"); responder lá.
- **Espera:** no pai, o passo e a execução ficam "Aguardando você" e a duração do passo não corre;
  a tela da sub-execução mostra "Sub-execução de #<pai>" e o aviso com os botões; "Rodar de novo"
  não é oferecido na sub-execução; depois da resposta, a sub conclui e o pai retoma e conclui, sem
  recarregar nenhuma das duas telas.
- **Prioridade:** P1.

### UI-WF-74 — Sub-execução que pausa no laço não avisa "pausou" para depois sumir

- **Regra:** WF-11.
- **Dados:** como UI-WF-73, com o S-WF-LACO no lugar do S-WF-PERG.
- **Passos:** rodar o pai; abrir o Feed; abrir o item da pausa.
- **Espera:** se o Feed diz que a execução pausou, a tela dela está "Pausada" com Continuar e
  Encerrar; ou então não há aviso de pausa e o item diz que foi cancelada.
- **Prioridade:** P2. **Expõe WF-11** (hoje o Feed avisa "pausou" e a execução abre cancelada).

### UI-WF-75 — Prazo vencido da Pergunta aparece na execução e no Feed

- **Regra:** CLAUDE.md ("confirmar vencido segue por Não, texto vencido falha"); doc 20
  (Expirada: "Expirou sem resposta." e o motivo).
- **Dados:** S-WF-PERG e S-WF-TEXTO com prazo de 1 hora, aguardando; com o app parado, `sql()`
  recua `expires_at`.
- **Passos:** reabrir o app; esperar a varredura; abrir as duas execuções e os itens no Feed.
- **Espera:** a de confirmar seguiu pelo Não (aqui, "Falhou" pelo Fim falhou, com o ramo Não no
  passo); a de texto está "Falhou" com o motivo do prazo; no Feed os itens têm o chip "Expirada" e
  "Expirou sem resposta."; sem botões de resposta.
- **Prioridade:** P1.

### UI-WF-76 — Falha do passo: aviso, Ver nó e Copiar comando

- **Regra:** doc 18, "Avisos" e o parágrafo do `failureCommand`.
- **Dados:** workflow cujo passo falha (o falso termina com erro quando recebe `--resume` de sessão
  desconhecida; ou um agente do Claude Code que sumiu, `claudeAgentRefusal`).
- **Passos:** rodar; ler o aviso; "Ver nó"; "Copiar comando".
- **Espera:** aviso "Problema no nó <título>" com o motivo; "Ver nó" seleciona o nó e abre o passo;
  com sessão, "Copiar comando" põe `cd <pasta> && claude --resume <sessão>` na área de
  transferência e mostra "Copiado: …"; sem sessão, o botão não existe. O nó tem borda de erro e o
  chip "Falhou" (ícone e texto).
- **Prioridade:** P1.

### UI-WF-77 — Rodar de novo com a mesma entrada

- **Regra:** doc 18, "Cabeçalho" (Rodar de novo; com acesso total confirma).
- **Dados:** execução concluída do S-WF-ECO com entrada "olá"; outra de workflow com Acesso total.
- **Passos:** "Rodar de novo" nas duas.
- **Espera:** na primeira, nova execução com a mesma entrada (`workflow_runs get`) e a tela vai
  para ela. Na segunda, modal "Rodar de novo com acesso total?" com "Rodar com acesso total" e
  "Voltar"; Voltar não cria execução.
- **Prioridade:** P1.

### UI-WF-78 — Execução excluída por fora e falha de leitura

- **Regra:** doc 18 ("Esta execução não existe mais"; "Não deu para carregar a execução").
- **Dados:** execução concluída aberta.
- **Passos:** (a) excluir o workflow dela pelo MCP; (b) em outra, trocar `workflowRun:get` por um
  que lança, reabrir, restaurar, "Tentar de novo".
- **Espera:** (a) a tela vira "Esta execução não existe mais. Execuções terminadas ficam 7 dias."
  sem recarregar; (b) "Não deu para carregar a execução" e, depois, a execução carrega.
- **Prioridade:** P1.

### UI-WF-79 — Aba Execuções: filtros no main, ao vivo e vazio

- **Regra:** doc 18, "Aba Execuções" (filtros vão ao `listWorkflowRuns`; recarrega nos eventos).
- **Dados:** execuções em vários estados de dois workflows; uma de time com tarefa.
- **Passos:** abrir `/workflows?tab=runs`; filtrar por "Filtrar por estado" = Falhou; por
  "Filtrar por workflow"; por "Filtrar por task"; combinar até zerar; "Limpar filtros". Com a aba
  aberta, disparar uma execução pelo MCP.
- **Espera:** cada filtro deixa só as linhas certas; o vazio com filtro diz "Nenhuma execução com
  esses filtros."; "Limpar filtros" devolve tudo; a execução disparada pelo MCP aparece no topo
  sozinha, com origem "MCP", e o estado da linha muda até "Concluída"; o texto "Execuções e
  transcrições ficam 7 dias" está à direita. O chip de estado da linha tem ícone e texto.
- **Prioridade:** P1.

### UI-WF-80 — Contador da sidebar e barra de status

- **Regra:** CLAUDE.md ("o contador de Workflows da sidebar soma pausadas e aguardando"); doc 18,
  "Sidebar" e "Barra de status e paleta".
- **Dados:** uma execução pausada (S-WF-LACO), duas aguardando (S-WF-PERG), uma rodando
  (S-WF-DORMIR) e uma na fila.
- **Passos:** ficar em outra tela (Tarefas); ler o item Workflows e a barra de status; responder
  uma pergunta pelo MCP (`feed answer`); clicar na barra de status.
- **Espera:** o item Workflows mostra 3, com a dica "1 execução pausada e 2 aguardando sua
  resposta"; a barra mostra "1 rodando · 1 pausada · 2 aguardando você · 1 na fila" (só partes
  diferentes de zero); depois da resposta pelo MCP, viram 2 e "1 aguardando você" sem tocar na
  tela; o clique (e Enter com foco) abre `/workflows?tab=runs`. Sem nada ativo, a parte de
  workflows some da barra.
- **Prioridade:** P0.

### UI-WF-81 — Fila do app: no máximo duas rodando

- **Regra:** CLAUDE.md, "Filas" (`MAX_CONCURRENT_RUNS` = 2; uma por workflow fora de time).
- **Dados:** três cópias do S-WF-DORMIR.
- **Passos:** rodar as três pela central; abrir a aba Execuções; abrir a terceira; cancelar a
  primeira.
- **Espera:** duas "Rodando" e uma "Na fila"; a tela da terceira diz que espera uma vaga no app;
  ao cancelar a primeira, a terceira vira "Rodando" sozinha; a duração da que está na fila é "—".
- **Prioridade:** P1.

### UI-WF-82 — Execução com permissão trocada depois de começar

- **Regra:** WF-07.
- **Dados:** S-WF-PERG em Restrita, aguardando; depois trocar o workflow para Acesso total pela
  tela (Opções, com confirmação).
- **Passos:** responder a pergunta; abrir o passo seguinte.
- **Espera:** a execução segue com a permissão com que começou (o argv do passo seguinte não tem
  `--dangerously-skip-permissions`), ou a tela avisa antes de responder que a permissão mudou.
- **Prioridade:** P1. **Expõe WF-07** (hoje a retomada usa a permissão atual do workflow).

### UI-WF-83 — Passo aberto mantém a aba e o log ao vivo não pula

- **Regra:** doc 18, "Passos" ("a aba escolhida vale para o próximo passo aberto"; log relido
  quando chega texto novo).
- **Dados:** workflow com dois passos de Agente.
- **Passos:** abrir o primeiro passo, escolher a aba Saída; abrir o segundo; voltar ao primeiro.
- **Espera:** o segundo abre em Saída; trocar de passo não zera a rolagem da lista "Passos"; com um
  passo rodando, a aba Log cresce sem a tela piscar (o elemento do log é o mesmo nó do DOM entre
  dois eventos).
- **Prioridade:** P2.

### UI-WF-84 — Execução na janela estreita

- **Regra:** doc 18 (Passos à direita a partir de 1200 px, abaixo do canvas antes disso).
- **Dados:** execução concluída.
- **Passos:** janela 1440, depois 1000, depois 600.
- **Espera:** em 1000 px a região "Passos" fica abaixo do canvas e continua alcançável por Tab; em
  600 px não há rolagem horizontal da página e Cancelar/Rodar de novo continuam visíveis.
- **Prioridade:** P2. **[visual: usuário]**

## Agentes

### UI-AG-01 — Catálogo vazio explica e oferece criar

- **Regra:** doc 18, "Agentes e Skills" ("Sem nenhum item da Pamis, um `Alert` explica e oferece
  criar"; contador da aba só depois de carregar).
- **Dados:** banco novo; `HOME` sem `~/.claude`.
- **Passos:** abrir `/catalog`; trocar para a aba Skills.
- **Espera:** `Alert` com a oferta de criar; botões "Novo agente" e, na outra aba, "Nova skill";
  contadores das abas em 0; `?tab=skills` na URL ao trocar.
- **Prioridade:** P1.

### UI-AG-02 — Criar agente

- **Regra:** doc 18, "Agente e skill" (modo novo: "Criar agente grava tudo de uma vez e volta para
  a aba").
- **Dados:** nenhum.
- **Passos:** "Novo agente"; preencher nome "Revisor", descrição, instruções no editor; Modelo
  "sonnet"; "Criar agente".
- **Espera:** rota `/catalog/agents/novo` até criar; `message` "Agente criado: Revisor"; volta para
  `/catalog` na aba Agentes com a linha "Revisor", Origem Pamis, Modelo "sonnet". `manage_agents`
  (list/get) devolve as instruções em Markdown. Com o nome vazio, "Criar agente" não cria.
- **Prioridade:** P0.

### UI-AG-03 — Editar agente grava ao sair do campo e 400 ms depois da tecla

- **Regra:** doc 18 (nome e descrição "gravados ao sair do campo"; corpo "400 ms depois da última
  tecla"; indicador Salvo / Salvando… / Não salvo).
- **Dados:** S-AG.
- **Passos:** abrir o agente; mudar a descrição e sair do campo; digitar nas Instruções; esperar o
  indicador; sair pela seta de voltar logo depois de digitar mais uma palavra.
- **Espera:** "Salvo" depois de cada mudança; pelo MCP o agente tem a descrição e as instruções
  novas, inclusive a última palavra digitada antes de sair. Modelo vazio mostra "Herdar do
  workflow" e, na tabela, "herda".
- **Prioridade:** P0.

### UI-AG-04 — Agente mudado de fora: recarrega ou pede a escolha

- **Regra:** doc 18, "Mudança de fora" (`useCatalogSync`); guia §8 (aviso acima do cabeçalho).
- **Dados:** S-AG aberto.
- **Passos:** (a) sem edição pendente, `manage_agents update` trocando a descrição; (b) digitar
  nas Instruções e, antes dos 400 ms, mandar outro update; escolher "Carregar a versão nova";
  repetir e tentar sair pela sidebar com o aviso aberto.
- **Espera:** (a) a descrição muda sozinha; (b) aviso "Este agente mudou fora desta tela e você tem
  mudanças não salvas." com "Manter as minhas" e "Carregar a versão nova"; carregar mostra o texto
  do MCP; com o aviso aberto, sair pergunta "Sair sem salvar?" (Ficar com o foco, Descartar).
- **Prioridade:** P1.

### UI-AG-05 — Excluir agente em uso é recusado com a lista

- **Regra:** CLAUDE.md, "Exclusão" ("agente usado por membro ou nó … recusados"); doc 18,
  "Excluir" (`catalogDelete.tsx`).
- **Dados:** S-AG usado no S-WF-ECO e no S-TIME (cargo) e como apoio de um membro.
- **Passos:** na tabela, "Mais ações de Revisor E2E" → Excluir….
- **Espera:** aviso "Não dá para excluir…" listando o workflow, os cargos (cargo · time) e o apoio
  ("apoio de <cargo> (<time>)"); só o botão "Entendi"; a linha continua; a coluna "Usado em" mostra
  "N workflows · N cargos · N apoios". Tirado de todos os usos, Excluir… confirma ("Excluir …?",
  Excluir/Cancelar) e a linha some.
- **Prioridade:** P0.

### UI-AG-06 — Duplicar e excluir pela tela do agente

- **Regra:** doc 18 (`⋯` do agente: Duplicar e Excluir…; "Excluir também volta para a aba").
- **Dados:** agente sem uso.
- **Passos:** "Mais ações" → Duplicar; na cópia, "Mais ações" → Excluir… → Excluir.
- **Espera:** "Cópia criada: …" e a tela da cópia abre; depois de excluir, volta para `/catalog`
  na aba Agentes e a cópia não está na lista.
- **Prioridade:** P2.

### UI-AG-07 — Agente do Claude Code é só leitura

- **Regra:** doc 18, "Do Claude Code" e "Linhas" (`Lock`, selo "Claude Code").
- **Dados:** `~/.claude/agents/auditor.md` no `HOME` temporário, com frontmatter e corpo.
- **Passos:** abrir `/catalog`; "Procurar no Claude Code"; abrir "auditor"; tentar editar; mudar o
  arquivo no disco; tirar e devolver o foco da janela.
- **Espera:** `message` dizendo quantos achou; linha com Origem "Claude Code" e a dica "Instalado
  no Claude Code: só leitura aqui"; rota `/catalog/agents/claude?name=auditor`; alerta "Agente do
  Claude Code · só leitura" com o arquivo; campos desabilitados; seção Arquivo com o caminho e
  "Abrir pasta"; depois do foco, o corpo mostra o texto novo. `manage_agents list` não ganhou
  registro só por abrir.
- **Prioridade:** P1.

### UI-AG-08 — Filtros do catálogo e "Limpar filtros"

- **Regra:** doc 18, "Barra" e "Vazio".
- **Dados:** agentes da Pamis (global e do S-TIME) e um do Claude Code.
- **Passos:** buscar por um nome que não existe; "Limpar filtros"; escolher Origem "Claude Code";
  escolher o time no seletor "Time".
- **Espera:** "Nenhum agente com esses filtros." e "Limpar filtros", que zera busca, origem e
  time; a origem filtra as duas abas; com o time, aparecem os dele e os globais; o contador da aba
  acompanha o filtro.
- **Prioridade:** P2.

### UI-AG-09 — Catálogo ao vivo e falha de leitura isolada

- **Regra:** doc 18 ("cada tabela fica num `RegionBoundary` próprio"); `workflows:refresh`.
- **Dados:** `/catalog` aberto.
- **Passos:** criar um agente pelo MCP; depois trocar `skill:list` por um handler que lança e abrir
  a aba Skills; voltar para Agentes.
- **Espera:** o agente novo aparece na tabela sem recarregar; a aba Skills mostra o erro com ação
  de recuperar e a aba Agentes continua funcionando.
- **Prioridade:** P1.

## Skills

### UI-SK-01 — Criar skill

- **Regra:** doc 18 (skill em mono, placeholder `nome-da-skill`; "Criar skill").
- **Dados:** nenhum.
- **Passos:** aba Skills → "Nova skill"; nome "checar-lint", descrição ("Quando usar"), corpo;
  "Criar skill".
- **Espera:** `message` "Skill criada: checar-lint"; volta para `/catalog?tab=skills` com a linha;
  `manage_agents` (`kind: skill`) devolve o corpo em Markdown, sem frontmatter duplicado.
- **Prioridade:** P0.

### UI-SK-02 — Vincular e desvincular skill no agente

- **Regra:** doc 18, "Lateral do agente" (Skills vinculadas; `X` desvincula).
- **Dados:** S-AG e a skill "checar-lint" sem vínculo.
- **Passos:** abrir o agente; em "Vincular skill" escolher "checar-lint"; abrir a skill e ler
  "Agentes que usam"; voltar ao agente e clicar "Desvincular checar-lint".
- **Espera:** a skill entra em "Skills vinculadas"; na skill, "Agentes que usam" lista "Revisor
  E2E"; na tabela de Skills a coluna "Agentes que usam" mostra o agente; depois de desvincular,
  some dos três lugares.
- **Prioridade:** P1.

### UI-SK-03 — Excluir skill vinculada é recusado

- **Regra:** CLAUDE.md ("skill em uso … recusados"); doc 18, "Excluir".
- **Dados:** S-SK (vinculada ao S-AG).
- **Passos:** "Mais ações de checar-lint" → Excluir….
- **Espera:** aviso "Não dá para excluir…" com o agente na lista e "Entendi"; a skill continua.
  Desvinculada, a exclusão confirma e conclui.
- **Prioridade:** P0.

### UI-SK-04 — Skill usada só num passo: o main recusa e a tela mostra

- **Regra:** doc 18 ("O main também recusa (… skill em passo de workflow) e a mensagem dele vira o
  mesmo aviso").
- **Dados:** skill sem vínculo com agente, posta como extra tracejada num nó Agente de um workflow
  (pelo editor: arrastar a skill para cima do nó).
- **Passos:** no catálogo, Excluir… → Excluir.
- **Espera:** depois da confirmação, aviso "Não dá para excluir …" com o motivo do main; a skill
  continua na lista; nada de `message` genérico sumindo sozinho.
- **Prioridade:** P1.

### UI-SK-05 — Skill extra no passo e troca de agente

- **Regra:** doc 18, "Paleta" e "Propriedades" (`SkillsField`, `splitExtras`).
- **Dados:** S-AG com "checar-lint"; outra skill "rodar-testes"; outro agente sem skills.
- **Passos:** no editor, arrastar "rodar-testes" para cima do nó Agente; arrastar "checar-lint"
  para o mesmo nó; trocar o agente do nó.
- **Espera:** "rodar-testes" vira etiqueta tracejada e a mensagem "rodar-testes só neste passo";
  "checar-lint" mostra "Este passo já usa checar-lint."; no painel, as do agente aparecem sem borda
  e só leitura, a extra é removível; depois da troca de agente a extra fica e uma mensagem diz
  quais saíram, se alguma.
- **Prioridade:** P2.

### UI-SK-06 — Skill mudada de fora

- **Regra:** doc 18, "Mudança de fora" ("Esta skill mudou fora desta tela…"; "Skill não
  encontrada").
- **Dados:** skill aberta.
- **Passos:** (a) digitar no Corpo e mandar update pelo MCP; "Manter as minhas"; (b) excluir a
  skill pelo MCP com a tela aberta.
- **Espera:** (a) aviso com as duas ações; manter grava por cima (o MCP vê o texto local);
  (b) a tela mostra "Skill não encontrada" com caminho de volta.
- **Prioridade:** P1.

## Times

### UI-TIME-01 — Lista vazia e Novo time

- **Regra:** doc 19, "Lista" (vazio, `NewTeamModal`).
- **Dados:** banco novo.
- **Passos:** abrir `/teams`; "Novo time"; tentar Salvar sem nome; digitar "Squad do app",
  escolher o modelo padrão e uma cor; Salvar.
- **Espera:** vazio "Nenhum time ainda." com a explicação dos cargos; modal "Novo time" com Nome
  (placeholder "Ex.: Squad do app"), Modelo padrão e Cor; sem nome ou sem modelo não cria; depois: "Time criado: Squad do app.
  Monte o organograma." e a rota `/teams/<id>` na aba Organograma. As amostras de cor têm nome
  acessível (cada opção é anunciada pelo nome da cor).
- **Prioridade:** P0.

### UI-TIME-02 — Lista cheia: card, tabela e menu

- **Regra:** doc 19, "Lista" (card, tabela, `⋯` e clique direito; `ticktask:teams-view`).
- **Dados:** S-TIME com S-WF-TIME na entrada e uma tarefa; um time sem membros.
- **Passos:** ler os dois cards; alternar "Visualização" para Tabela; abrir "Mais ações de Squad
  E2E"; clicar "Ver workflows do time"; voltar; clique direito na linha.
- **Espera:** o card do S-TIME mostra Líder "Tech Lead · Revisor E2E", Membros 2, a tarefa (link
  "Ver as 1 tarefas do time" → aba Tarefas), Entrada com o workflow e Fila "Vazia"; o outro mostra
  "Sem organograma" e "Nenhum workflow"; o menu tem Abrir organograma, Tarefas, Entrada, Fila, Ver
  workflows do time e Excluir…; "Ver workflows do time" abre `/workflows?team=<id>` já filtrada; a
  Tabela continua escolhida depois de recarregar.
- **Prioridade:** P1.

### UI-TIME-03 — Montar o organograma: membros, chefe e líder

- **Regra:** doc 19, "Aba Organograma" (paleta, "Reporta a", `checkReportsTo`); CLAUDE.md
  (`shared/teamTree.ts`).
- **Dados:** time novo; S-AG.
- **Passos:** dar duplo clique em "Revisor E2E" na paleta (vira o líder); preencher Cargo "Tech
  Lead"; duplo clique de novo; Cargo "Engenheiro"; duplo clique de novo; Cargo "Revisor"; no painel
  do Revisor, trocar "Reporta a" para Engenheiro.
- **Espera:** o primeiro nasce "Líder: …"; os outros nascem sob o líder; depois da troca a mensagem
  "Revisor agora responde a Engenheiro (antes: Tech Lead)"; o cartão do Engenheiro diz "Delega a 1
  subordinado" (ou o texto equivalente) e o do Revisor "Ninguém abaixo"; o indicador chega a
  "Salvo"; `manage_teams` (get) devolve os três com os `reports_to` certos.
- **Prioridade:** P0.

### UI-TIME-04 — Ciclo e ligação inválida são recusados com explicação

- **Regra:** doc 19 ("Ciclo e ligação até o líder único são recusados com a explicação").
- **Dados:** organograma do UI-TIME-03.
- **Passos:** no painel do Engenheiro, abrir "Reporta a"; tentar puxar a ligação da base do Revisor
  até o topo do Engenheiro (ciclo); tentar ligar alguém ao topo do líder único.
- **Espera:** o seletor "Reporta a" do Engenheiro não oferece quem está abaixo dele; a ligação em
  ciclo é recusada com `message.warning` e o motivo; o líder único não tem entrada no topo; o
  organograma gravado não muda.
- **Prioridade:** P1.

### UI-TIME-05 — Cargo vazio não é gravado

- **Regra:** doc 19, "Problemas" ("Cargo vazio ou organograma inválido não são gravados: o
  indicador fica em não salvo até corrigir").
- **Dados:** S-TIME aberto.
- **Passos:** apagar o texto do Cargo do Engenheiro; esperar; abrir Problemas; sair da tela pela
  sidebar e voltar.
- **Espera:** indicador em "Não salvo"; Problemas lista o cargo vazio como erro e o cartão mostra o
  ícone "Erro"; pelo MCP o cargo continua "Engenheiro"; ao voltar, a tela mostra o que está no
  banco. A saída não some com a edição sem dizer nada: ou pergunta, ou o indicador já avisava.
- **Prioridade:** P1.

### UI-TIME-06 — Agentes de apoio: adicionar, "quando usar" e limite

- **Regra:** CLAUDE.md, "Agentes de apoio do membro" (`checkSupportAgents`, `MAX_SUPPORT_AGENTS`);
  doc 19, "Painel do membro".
- **Dados:** S-TIME; mais nove agentes globais.
- **Passos:** selecionar o Engenheiro; "Adicionar agente de apoio" e escolher um; deixar "Quando
  usar" vazio; abrir Problemas; preencher; adicionar até oito; tentar o nono; abrir o seletor de
  um apoio.
- **Espera:** contagem "1 de 8" em mono; com o texto vazio, o campo tem borda de aviso e Problemas
  diz "Diga quando usar <agente>" (aviso, não impede salvar); o cartão mostra "+1 de apoio"; no
  oitavo, "Adicionar agente de apoio" fica desligado com o motivo na dica e abaixo do botão; o
  seletor não oferece o agente principal nem os já escolhidos; "Quando usar" para em 300
  caracteres. `manage_teams` devolve `support_agents` na ordem da tela.
- **Prioridade:** P0.

### UI-TIME-07 — Trocar o principal por um apoio tira o apoio da lista

- **Regra:** doc 19 (`withMainAgent` em `orgChart.ts`).
- **Dados:** Engenheiro com principal A e apoio B.
- **Passos:** em "Agente principal", escolher B.
- **Espera:** B vira o principal e sai de "Agentes de apoio" ("0 de 8"); nenhum erro de lista
  inválida em Problemas; o MCP confirma.
- **Prioridade:** P1.

### UI-TIME-08 — Modo iterativo aparece no cartão e chega ao passo

- **Regra:** CLAUDE.md, "Modo iterativo do membro"; doc 19 (Switch, linha no cartão, "O que o
  Claude Code recebe").
- **Dados:** S-TIME; workflow do time com nó Membro Engenheiro e prompt `LISTAR_TOOLS`.
- **Passos:** selecionar o Engenheiro; ligar o Switch "Modo iterativo"; ler a nota e "O que o
  Claude Code recebe"; esperar "Salvo"; rodar o workflow; abrir a Saída do passo. Desligar e rodar
  de novo.
- **Espera:** o cartão ganha "Modo iterativo: pergunta a você"; a nota abaixo do Switch muda; o
  texto de identidade ganha a instrução do `ask_user`; com o modo ligado, a Saída ("TOOLS …")
  contém `ask_user`; desligado, não contém e a linha some do cartão.
- **Prioridade:** P0.

### UI-TIME-09 — Tornar líder e Desligar do chefe; Desfazer volta

- **Regra:** doc 19 ("Tornar líder", "Desligar", `unlinkMember`; "Desfazer volta a ligação").
- **Dados:** organograma do UI-TIME-03.
- **Passos:** clique direito no Engenheiro → "Desligar do chefe"; abrir Problemas; `Ctrl+Z`;
  selecionar o Engenheiro → "Tornar líder".
- **Espera:** depois de desligar, o Engenheiro vira "Líder: Engenheiro" levando o Revisor, e
  Problemas avisa "O time tem 2 líderes"; `Ctrl+Z` devolve a ligação; "Tornar líder" põe o Tech
  Lead abaixo do Engenheiro e sobra um líder só.
- **Prioridade:** P1.

### UI-TIME-10 — Apagar membro usado em workflow é recusado

- **Regra:** CLAUDE.md, "Exclusão" ("membro usado em nó é recusado"); doc 19, "Apagar".
- **Dados:** S-TIME e S-WF-TIME (nó Membro Engenheiro).
- **Passos:** selecionar o Engenheiro → "Apagar membro".
- **Espera:** aviso "Não dá para apagar Engenheiro" com o workflow na lista e "Entendi"; o membro
  continua no canvas e no MCP.
- **Prioridade:** P0.

### UI-TIME-11 — Apagar o líder com subordinados e apagar membro do meio

- **Regra:** doc 19 ("Escolha outro líder antes"; "os subordinados passam ao chefe dele").
- **Dados:** Tech Lead → Engenheiro → Revisor, sem uso em workflow.
- **Passos:** apagar o Tech Lead; ler; apagar o Engenheiro; confirmar.
- **Espera:** primeiro, aviso "Escolha outro líder antes" com "Tech Lead é o líder e tem
  subordinados. Use Tornar líder em outro membro e apague depois."; depois, confirmação "Apagar o
  membro Engenheiro?" (Apagar/Cancelar), "Membro apagado" e o Revisor passa a responder ao Tech
  Lead (canvas e MCP). `Ctrl+Z` traz o Engenheiro de volta com o mesmo id depois de salvar.
- **Prioridade:** P0.

### UI-TIME-12 — Excluir time com tarefas ou workflows é recusado

- **Regra:** CLAUDE.md ("time com tarefas, workflows ou execução ativa é recusado"); doc 19,
  "Excluir" (`teamDeleteBlockers`).
- **Dados:** S-TIME com S-WF-TIME e uma tarefa.
- **Passos:** na lista, "Mais ações de Squad E2E" → Excluir…; depois o mesmo pelo `⋯` da tela do
  time ("Excluir time…") e pela aba Configuração.
- **Espera:** nos três caminhos, aviso "Não dá para excluir o time Squad E2E" com as tarefas e os
  workflows e "Entendi"; o time continua. Sem tarefas nem workflows: confirmação "Excluir o time
  …?" com "O organograma sai junto. Agentes e skills continuam no catálogo.", "Time excluído" e
  volta à lista; os agentes continuam no catálogo.
- **Prioridade:** P0.

### UI-TIME-13 — Excluir time com execução ativa mostra a recusa do main

- **Regra:** doc 19 ("o main também recusa time usado em nó Membro ou com execução ativa, e o
  motivo aparece no mesmo aviso").
- **Dados:** time sem tarefas e sem workflows próprios, com uma execução ativa de um workflow
  global rodada com o time (ou sub-execução), conforme o `workflow_guide` permitir.
- **Passos:** Excluir time… → Excluir.
- **Espera:** aviso "Não dá para excluir o time …" com o motivo do main; nada apagado.
- **Prioridade:** P2.

### UI-TIME-14 — Time mudado de fora e saída com aviso

- **Regra:** doc 19 ("Este time mudou fora desta tela"; trocar de aba não pergunta; "Time não
  encontrado").
- **Dados:** S-TIME aberto.
- **Passos:** (a) `manage_teams` renomeia o time, sem edição pendente; (b) editar um Cargo e, antes
  do autosave, `manage_teams` muda outro membro; trocar para a aba Fila; tentar sair pela sidebar;
  (c) excluir o time pelo MCP com a tela aberta.
- **Espera:** (a) o nome muda sozinho; (b) aviso com "Manter as minhas" e "Carregar a versão nova";
  trocar de aba não pergunta; sair pergunta "Sair sem salvar?"; (c) "Time não encontrado" com o
  botão para a lista.
- **Prioridade:** P1.

### UI-TIME-15 — Aba Entrada: adicionar, ordenar, modo e tirar

- **Regra:** doc 19, "Aba Entrada" (`teamEntry:set` grava na hora); CLAUDE.md, "Filas" (cadeia ou
  cada um sozinho).
- **Dados:** S-TIME com dois workflows do time e um global, nenhum na entrada.
- **Passos:** ler o aviso; em "Adicionar workflow de entrada" escolher dois; "Descer <primeiro>";
  trocar o segundo para Isolado; desligar o primeiro ("Ligar <nome>"); "Tirar <nome> da entrada".
- **Espera:** começa com "Sem workflow de entrada" e a explicação; cada ação grava na hora (o MCP
  vê) e a lista volta na ordem salva; "Subir" do primeiro e "Descer" do último ficam desligados; o
  bloco "Ao receber uma tarefa" muda com a lista; na central, o workflow ganha o selo "Entrada do
  time" e o gatilho "Tarefa recebida" sem recarregar.
- **Prioridade:** P1.

### UI-TIME-16 — Entregar tarefa ao time pela tarefa: confirma na primeira vez

- **Regra:** doc 02, bloco Time (`teamIntakeConfirm`); CLAUDE.md (`assignTeam`, único caminho de
  `tasks.team_id`).
- **Dados:** S-TIME com S-WF-TIME na entrada (prompt `DORMIR`); S-TASK.
- **Passos:** no detalhe da tarefa, Detalhes → Time → escolher "Squad E2E"; ler a confirmação;
  confirmar; ler o cabeçalho; abrir `/teams/<id>?tab=fila`.
- **Espera:** a primeira entrega pede confirmação com a lista dos workflows de entrada; depois, o
  selo do time aparece no cabeçalho da tarefa com o estado da fila (ícone e texto), o status da
  tarefa muda conforme a regra do recebimento, e a aba Fila mostra a tarefa em "Agora" com o membro
  atual e a execução "1 de 1". Uma segunda tarefa entregue ao mesmo time não pede confirmação e
  fica em "Esperando a vez".
- **Prioridade:** P0.

### UI-TIME-17 — Tarefa bloqueada não entra no time

- **Regra:** CLAUDE.md ("tarefa bloqueada é recusada com `BLOCKED_FOR_TEAM`").
- **Dados:** S-TASK dependendo de outra tarefa aberta (`task_dependencies`); S-TIME.
- **Passos:** escolher o time no campo Time da tarefa (ou "Enviar ao time…" pela lista).
- **Espera:** mensagem de erro dizendo que a tarefa está bloqueada; o campo Time volta a "Sem
  time"; `get_task` sem `team_id`; nenhuma execução criada.
- **Prioridade:** P0.

### UI-TIME-18 — Fila ao vivo: membro atual e delegação

- **Regra:** doc 19, "Aba Fila" (recarrega em `workflow:runEvent`, `workflows:refresh`,
  `tasks:refresh`).
- **Dados:** estado do UI-TIME-16, com um workflow de entrada em cadeia e outro depois dele.
- **Passos:** deixar a aba Fila aberta; cancelar a execução atual pelo MCP (`workflow_runs`).
- **Espera:** "Agora" muda sem tocar na tela; a cadeia interrompida aparece em "Recebimentos
  recentes" com o resultado e a nota de onde parou e quem foi cancelado; a aba Fila perde o ponto
  ao vivo; o contador de Times na sidebar cai; a segunda tarefa sai de "Esperando a vez" e vira
  "Agora".
- **Prioridade:** P1.

### UI-TIME-19 — Tirar da fila e tirar do time

- **Regra:** doc 19, "Aba Tarefas" e "Aba Fila" (`team:cancelQueue` só cancela o que espera; tirar
  do time cancela a fila e deixa a execução em curso terminar).
- **Dados:** duas tarefas no S-TIME, uma rodando (`DORMIR`), uma esperando.
- **Passos:** aba Fila → "Tirar da fila" na que espera → confirmar; aba Tarefas → `⋯` da que roda →
  "Tirar do time…" → confirmar.
- **Espera:** confirmação "Tirar esta tarefa da fila?" com "Ela continua no time, sem rodar. Use
  Enviar de novo ao time na tarefa para pôr de volta." e botões "Tirar da fila"/"Voltar"; depois,
  "Tarefa fora da fila. Ela continua no time, sem rodar." e a coluna Fila diz "Só marcada".
  "Tirar a tarefa do time?" com "Tirar do time"/"Manter"; depois "Tarefa fora do time", a linha
  some e a execução em curso continua "Rodando" até acabar.
- **Prioridade:** P1.

### UI-TIME-20 — "Enviar de novo ao time" só com a fila concluída ou só marcada

- **Regra:** doc 19 ("Enviar de novo ao time (só com a fila concluída ou só marcada)"); WF-17.
- **Dados:** uma tarefa com recebimento rodando, uma "Só marcada", uma "Concluída".
- **Passos:** abrir o `⋯` ("Mais ações de #<id>") de cada linha; reenviar a "Só marcada".
- **Espera:** a que roda não oferece "Enviar de novo ao time"; as outras duas oferecem; depois,
  "#<id> entrou de novo na fila do time" e um único recebimento novo (`workflow_runs list`). Com
  isso a tela não deixa abrir dois recebimentos da mesma tarefa (o caminho do WF-17 fica só no
  IPC/MCP).
- **Prioridade:** P1.

### UI-TIME-21 — Fila parada: aviso e Resolver

- **Regra:** doc 19, "Aba Fila" ("Fila parada … Resolver (abre a execução)"); `teamQueueState`.
- **Dados:** S-TIME com o S-WF-LACO na entrada; tarefa entregue; execução pausada.
- **Passos:** abrir `/teams`; abrir o time na aba Fila; "Resolver".
- **Espera:** o card e o cabeçalho do time mostram "Fila parada" (ícone e texto); a aba Fila tem o
  aviso com o motivo; o membro em "Agora" diz "Ninguém: a execução espera você"; "Resolver" abre a
  execução pausada. Depois de Encerrar lá, voltar mostra "Sem fila" ou "Trabalhando" conforme o
  resto.
- **Prioridade:** P1.

### UI-TIME-30 — Time sem modelo

- **Regra:** doc 19, "Time sem modelo".
- **Dados:** time com workflow e `default_model` vazio no banco (time antigo).
- **Passos:** rodar o workflow; abrir a aba Entrada; "Escolher modelo"; escolher "Haiku 5.5"; limpar o campo.
- **Espera:** a execução é recusada com "está sem modelo"; o aviso leva à Configuração; o modelo grava; limpar é
  recusado e o campo volta ao valor gravado.
- **Prioridade:** P1.

### UI-TIME-22 — Configuração: acesso total, limites e pasta

- **Regra:** doc 19, "Aba Configuração"; CLAUDE.md, "Pasta protegida"; guia §11.
- **Dados:** S-TIME.
- **Passos:** Permissões → "Acesso total" → ler → "Manter restrita"; repetir → "Dar acesso total";
  mudar Delegações para 5; "Voltar aos de fábrica"; pôr 60 em Limite de turnos por passo e apagar; digitar `/etc` em Pasta de trabalho.
- **Espera:** modal "Dar acesso total ao time?" com "Dar acesso total" e "Manter restrita"; depois
  o aviso fixo "Este time roda com acesso total"; fora dos padrões aparece "Voltar aos de fábrica"
  e, neles, "Valores de fábrica" (3, 10, US$ 5, sem limite de turnos); `/etc` mostra o erro de pasta protegida e não
  grava (MCP confirma); os campos numéricos não aceitam fora de 1–5, 1–50 e 0,50–100.
- **Prioridade:** P1.

### UI-TIME-23 — Organograma só com teclado e na janela estreita

- **Regra:** doc 19 (atalhos; abaixo de `md` só leitura com aviso); guia §11.
- **Dados:** S-TIME.
- **Passos:** Tab até o canvas, Enter num membro, editar o Cargo, `Ctrl+S`, `Esc`, `Shift+1`.
  Depois janela 700×800.
- **Espera:** tudo acima funciona sem mouse; o foco é visível em cada parada; em 700 px aparece
  "Para editar o organograma, use uma janela com pelo menos 768px. Aqui dá para ver." e nada é
  editável.
- **Prioridade:** P2. **[visual: usuário]**

### UI-TIME-24 — Abas do time: URL, contagens e falha isolada

- **Regra:** doc 19 (`?tab=`; cada aba no próprio `RegionBoundary`; `?member=<id>`).
- **Dados:** S-TIME com tarefa e entrada; `team:queue` trocado por handler que lança.
- **Passos:** abrir `/teams/<id>?tab=tarefas`, `?tab=entrada`, `?tab=config`, `?tab=fila`,
  `?member=<id do Engenheiro>`.
- **Espera:** cada URL abre a aba certa, com ícone e contagem nas abas; a aba Fila mostra o erro
  com ação de recuperar e as outras seguem funcionando; `?member=` abre o Organograma com o
  Engenheiro selecionado e o painel dele aberto.
- **Prioridade:** P1.

### UI-TIME-25 — Nome do card pelo teclado

- **Regra:** doc 19, "Card" (nome é `Typography.Link` com reticências e dica; `Tab` chega nele e
  `Enter` abre).
- **Dados:** time com nome longo.
- **Passos:** levar o foco ao link do nome no card; `Enter`.
- **Espera:** a dica com o nome inteiro abre no foco; `Enter` abre `/teams/<id>`. O anel de foco
  inteiro, sem corte, é conferido pelo usuário.
- **Prioridade:** P1. **[visual: usuário]**

## Feed

### UI-FEED-01 — Sino: contagem, cor de aviso e rótulo acessível

- **Regra:** doc 20, "Sino"; CLAUDE.md, "Feed" (`feed:refresh`).
- **Dados:** três itens informativos não lidos (`feed publish`) e uma pergunta aguardando
  (S-WF-PERG rodando).
- **Passos:** ler o sino no header; publicar mais um item pelo MCP; abrir o painel.
- **Espera:** o botão tem nome acessível "Feed: 4 não lidos, 1 precisam de você" (conferir o texto
  exato com os números) e passa a 5 sem tocar na tela; com zero, "Feed: Nenhum não lido"; o painel
  abre com título "Feed" e o grupo "Precisam de você" no topo.
- **Prioridade:** P0.

### UI-FEED-02 — Painel: abas, vazio e "Marcar todas como lidas"

- **Regra:** doc 20, "Painel".
- **Dados:** como UI-FEED-01; e um banco novo para o vazio.
- **Passos:** trocar entre Todos, Não lidos e Precisam de você; "Marcar todas como lidas"; ler os
  vazios; "Abrir o Feed" na aba Precisam de você.
- **Espera:** as contas em cada aba batem com `feed counts`; depois de marcar, Não lidos mostra
  "Tudo lido." e o botão fica desligado; a pergunta continua em Precisam de você; banco novo: "O
  Feed está vazio…"; sem perguntas: "Nenhuma pergunta esperando você."; "Abrir o Feed" leva a
  `/feed?state=aguardando`; rodapé "Lidos e respondidos somem em 30 dias".
- **Prioridade:** P1.

### UI-FEED-03 — Responder confirmar pelo Feed retoma a execução

- **Regra:** CLAUDE.md (`answerFeed` → `onFeedAnswered` → `resumeWaiting`); doc 20, "Peça de
  resposta".
- **Dados:** S-WF-PERG aguardando.
- **Passos:** abrir `/feed`; clicar "Mostrar só elas" no aviso; clicar no item; no Drawer "Item do
  Feed", clicar "Confirmar".
- **Espera:** aviso "1 perguntas esperam sua resposta" (conferir o singular) com "Mostrar só elas";
  o detalhe tem "Sua resposta", o Contexto (Workflow, Execução, Passo) e "Abrir execução #<id>";
  depois: `message` "Resposta enviada: a execução #<id> segue.", o chip vira "Respondida" e o texto
  "Você respondeu **Confirmado** às HH:MM"; a execução termina "Concluída" (`workflow_runs get`); o
  contador de Feed e o de Workflows na sidebar caem.
- **Prioridade:** P0.

### UI-FEED-04 — Responder texto pelo painel do sino

- **Regra:** doc 20 (a mesma peça no painel, na lista e no detalhe).
- **Dados:** S-WF-TEXTO aguardando.
- **Passos:** abrir o sino; no item, digitar no campo "Responder: Qual o título?"; "Responder".
- **Espera:** "Responder" desligado com o campo vazio; depois de enviar, o item sai de "Precisam de
  você"; a execução segue com o texto em `{{anterior}}`.
- **Prioridade:** P1.

### UI-FEED-05 — Permissão pelo Feed com "Sempre permitir"

- **Regra:** CLAUDE.md, "Permissão de ferramenta"; doc 20 (`Checkbox`, Permitir envia `sempre`).
- **Dados:** S-WF-PERM aguardando.
- **Passos:** abrir o item no Feed; marcar "Sempre permitir `<regra>` neste workflow"; "Permitir".
- **Espera:** o bloco mono mostra a ferramenta e `npm test`; a nota diz que só o passo que pediu
  recebe; depois, "Você respondeu … (sempre neste workflow)"; a regra está em Opções → Permissões
  do workflow com "Ver no Feed" apontando para este item; `allowed_tools` no MCP tem a regra com
  `origin.run_id` e `origin.feed_item_id`.
- **Prioridade:** P0.

### UI-FEED-06 — Comando destrutivo no Feed não oferece "Sempre permitir"

- **Regra:** CLAUDE.md, "Comando destrutivo"; doc 20; análise A, lacuna 12.
- **Dados:** S-WF-DESTR aguardando.
- **Passos:** abrir o item pelo painel e pela tela.
- **Espera:** nos dois lugares não há a caixa "Sempre permitir"; aparece "Comando destrutivo pede a
  sua permissão a cada vez."; "Negar" devolve `deny` ao passo e nada é gravado no workflow.
- **Prioridade:** P0.

### UI-FEED-07 — "Abrir no Feed" da execução abre o item certo

- **Regra:** doc 18 ("Abrir no Feed leva a `/feed?state=aguardando&id=<item>`"); doc 20 (`?id=`).
- **Dados:** S-WF-PERG aguardando.
- **Passos:** na execução, "Abrir no Feed"; fechar o Drawer; abrir `/feed?id=999999`.
- **Espera:** a tela do Feed abre filtrada em "Aguardando resposta" com o Drawer do item aberto e o
  título na cor primária com `aria-current`; fechar o Drawer tira o `id` da URL; id inexistente
  abre o Drawer com "Este item não existe mais.".
- **Prioridade:** P1.

### UI-FEED-08 — Pergunta de execução esperando não apaga

- **Regra:** CLAUDE.md, "Apagar" (guarda no `DELETE`; `isFeedDeletable`); doc 20.
- **Dados:** S-WF-PERG aguardando; dois itens informativos; uma pergunta do MCP sem execução
  (`feed publish kind=confirmar`).
- **Passos:** abrir o detalhe da pergunta da execução; marcar as quatro linhas na tabela; "Apagar"
  no lote; confirmar.
- **Espera:** no detalhe, "Apagar" desligado com "Responda ou cancele a execução antes de apagar.";
  no lote, a confirmação "Apagar 4 itens do Feed?" diz quantas perguntas ficam; depois, o aviso diz
  que uma ficou; sobra só a pergunta da execução (a do MCP sem execução apagou). `feed list`
  confirma.
- **Prioridade:** P0.

### UI-FEED-09 — Pergunta com `run_id` de execução já encerrada fica presa

- **Regra:** WF-18.
- **Dados:** execução concluída; `feed publish kind=confirmar` com o `run_id` dela.
- **Passos:** abrir o item; tentar apagar.
- **Espera:** o item é apagável, ou a tela diz um caminho que existe (a execução já acabou, então
  "cancele a execução" não serve).
- **Prioridade:** P2. **Expõe WF-18** (hoje "Apagar" fica desligado mandando cancelar uma execução
  encerrada).

### UI-FEED-10 — Cancelar a execução expira a pergunta

- **Regra:** CLAUDE.md ("Run encerrada expira as perguntas dela", `settleQuestions`).
- **Dados:** S-WF-PERG aguardando; `/feed` aberto no item.
- **Passos:** em outra aba do teste, cancelar a execução pelo MCP; olhar o Drawer aberto.
- **Espera:** sem recarregar, o chip vira "Expirada", os botões de resposta somem e aparece
  "Expirou sem resposta." com o motivo; "Apagar" habilita; o contador de perguntas da sidebar cai.
- **Prioridade:** P1.

### UI-FEED-11 — Tela: busca, origem, status na URL e páginas

- **Regra:** doc 20, "Tela" (filtros vão ao SQL; `?state=`; páginas de 100).
- **Dados:** 130 itens informativos de origens diferentes (`feed publish` em laço), alguns lidos.
- **Passos:** buscar por uma palavra de um título; escolher Origem "MCP"; Status "Não lido";
  recarregar; limpar; "Mais antigos"; abrir `/feed?state=qualquercoisa`.
- **Espera:** cada filtro reduz a lista certa; a URL leva `?state=nao_lido` e a recarga mantém; com
  130 itens aparecem "Mais recentes"/"Mais antigos" e o intervalo "101–130"; trocar o filtro volta
  à primeira página; valor desconhecido de `state` vale como "Qualquer status"; filtro sem
  resultado: "Nenhum item com esses filtros." e "Limpar filtros".
- **Prioridade:** P1.

### UI-FEED-12 — Marcar lido, não lido e clicar leva ao destino

- **Regra:** doc 20, "Item" (clique marca como lido e leva ao destino, `feedRoute`).
- **Dados:** item com `task_id` da S-TASK; item sem destino.
- **Passos:** no painel do sino, clicar no título do primeiro; voltar; "Marcar como não lido";
  clicar no segundo.
- **Espera:** o primeiro abre `/task/<id>` e fica lido (sem o ponto, título sem peso 600 —
  conferido pelo estado em `feed list`); marcar como não lido devolve o ponto e a conta do sino; o
  item sem destino só marca como lido e o painel continua aberto.
- **Prioridade:** P1.

### UI-FEED-13 — Feed só com teclado

- **Regra:** doc 20 (título é `button`; `role="list"`/`listitem`); guia §11.
- **Dados:** S-WF-PERG aguardando.
- **Passos:** Tab até o sino, Enter; Tab até "Confirmar" do item; Enter; Esc.
- **Espera:** tudo sem mouse; ao abrir, o foco entra no painel; Esc fecha e o foco volta ao sino;
  a lista é anunciada como lista com itens.
- **Prioridade:** P1.

### UI-FEED-14 — Falha na primeira leitura tem "Tentar de novo"

- **Regra:** doc 20 ("Falha na primeira leitura: `Empty` com Tentar de novo"; `LoadErrorAlert`
  "Não deu para carregar o item").
- **Dados:** `feed:list` trocado por handler que lança; depois `feed:get`.
- **Passos:** abrir o sino e `/feed`; restaurar; "Tentar de novo". Abrir `/feed?id=<item fora da
  página>` com `feed:get` falhando.
- **Espera:** painel e tela mostram o erro com "Tentar de novo", que carrega depois da
  restauração; o Drawer mostra "Não deu para carregar o item" com a mensagem e "Tentar de novo"; o
  resto do shell segue usável.
- **Prioridade:** P1.

### UI-FEED-15 — Texto longo não vaza do painel nem do detalhe

- **Regra:** doc 20 (título "quebra em qualquer ponto"; bloco mono "quebra em qualquer ponto");
  guia §8 ("Texto nunca vaza").
- **Dados:** item com título de 200 caracteres sem espaço; pedido de permissão com comando de 400
  caracteres sem espaço (variante do falso).
- **Passos:** abrir o painel (420 px), o detalhe (440 px) e a execução.
- **Espera:** nos três, `scrollWidth <= clientWidth` do contêiner e nenhuma rolagem horizontal; o
  comando aparece inteiro (quebrado), sem reticências, porque o usuário decide em cima dele.
- **Prioridade:** P1. **[visual: usuário]**

## Tema, densidade e ao vivo

### UI-WF-90 — Tema escuro e densidade não quebram estado nem texto

- **Regra:** guia §9 e §14 ("status só com cor" proibido); skill `design-pamis`, item 8.
- **Dados:** uma execução em cada estado; S-TIME com fila parada; pergunta no Feed.
- **Passos:** pelo menu de aparência do header, escolher Escuro e depois a densidade compacta;
  passar por `/workflows`, a aba Execuções, uma execução, `/teams`, um time, `/catalog` e `/feed`.
- **Espera:** `document.documentElement` reflete o tema (o algoritmo escuro está ativo) e a
  preferência fica em `ticktask:theme`/`ticktask:density` depois da recarga; todo chip de estado
  (Na fila, Rodando, Pausada, Aguardando você, Concluída, Falhou, Cancelada; Fila parada,
  Trabalhando, Sem fila; Respondida, Expirada) tem texto visível além do ícone nos dois temas e nas
  duas densidades; nenhum controle some nem sobrepõe outro (caixas não se cruzam).
- **Prioridade:** P1. **[visual: usuário]** — contraste e aparência são do usuário.

### UI-WF-91 — Nada recarrega a janela em uso normal

- **Regra:** pedido do épico ("atualização ao vivo por eventos sem recarregar"); CLAUDE.md
  (`workflows:refresh`, `workflow:runEvent`, `feed:refresh`).
- **Dados:** S-WF-ECO, S-TIME.
- **Passos:** marcar `window.__e2e = 1`; rodar um workflow, responder uma pergunta, editar um time,
  criar agente pelo MCP, navegar pelas telas; conferir `window.__e2e` no fim e o log do main.
- **Espera:** o marcador continua lá; o stderr do app não tem recuperação de renderer
  (`rendererGuard`) nem erro não tratado; `app:logRendererError` não foi chamado.
- **Prioridade:** P0.

### UI-WF-92 — Listeners não acumulam ao entrar e sair das telas

- **Regra:** APP-21 (padrão de listener que não sai); `useLiveLoad`.
- **Dados:** S-WF-ECO.
- **Passos:** entrar e sair 20 vezes de `/workflows`, de uma execução e de `/teams`; disparar uma
  execução; contar as chamadas a `workflowRun:list` e `team:list` no main durante um evento (um
  contador posto no handler por `electronApp.evaluate`).
- **Espera:** o número de leituras por evento é o mesmo da primeira visita (não cresce com as
  visitas).
- **Prioridade:** P2.

### UI-WF-93 — Carregamento não pisca vazio

- **Regra:** doc 18 ("O contador da aba só aparece depois que a lista carrega"); guia §11.
- **Dados:** S-WF-ECO; handler `workflow:list` com atraso de 1 s (envolve o original).
- **Passos:** abrir `/workflows`; observar o primeiro segundo.
- **Espera:** durante a espera aparece o estado de carregamento, nunca o texto de lista vazia nem
  "Novo workflow" como convite de banco vazio; depois a lista aparece.
- **Prioridade:** P1.

---

## Achados de acessibilidade e de seletor

Registrados na leitura; conferir no app antes de virar tarefa.

- **A11Y-01 — Ligar nós não tem caminho por teclado.** As alças (`<Handle>` do `@xyflow/react` em
  `WfNode.tsx` e `OrgNode.tsx`) não têm rótulo nem tecla. Pelo teclado dá para criar nó (Enter na
  paleta), mover e apagar, e mudar o **Destino** de uma ligação que já existe, mas não criar a
  primeira ligação. No organograma o campo "Reporta a" cobre isso; no workflow não há equivalente.
  Sem ele, o UI-WF-31 só roda com `mouse.down/move/up`.
- **A11Y-02 — Alças sem seletor estável.** Para arrastar, o teste precisa das classes do xyflow
  (`.react-flow__handle`), que o guia §14 trata como DOM interno. Sugestão: `data-testid` por alça
  (`handle-<nó>-<saída>`).
- **A11Y-03 — Botão Rodar do editor.** O motivo do bloqueio fica só no `Tooltip`
  (`'Rodar (Ctrl+Enter)'` ou o motivo). Conferir se o botão desligado expõe o motivo ao leitor de
  tela (`aria-describedby`) ou se fica mudo.
- **A11Y-04 — Indicador Salvo / Salvando… / Não salvo.** Conferir se é região viva
  (`role="status"`); se não for, quem usa leitor de tela não sabe que o autosave falhou
  (UI-WF-34).
- **A11Y-05 — Linhas de tabela.** As linhas de Execuções e do Feed abrem pelo clique na linha; o
  alvo de teclado é o botão do título ou do `#id`. Conferir que toda linha tem esse alvo (a de
  Execuções usa `#id` e Workflow como links).
- **A11Y-06 — "Ver as 1 tarefas do time".** `aria-label` de `TeamList.tsx` não trata o singular.
- **A11Y-07 — Aviso "N perguntas esperam sua resposta".** Conferir o singular (UI-FEED-03).
- **A11Y-08 — Estados que mudam sozinhos.** Mudança de estado da execução (Rodando → Aguardando
  você) e a chegada de uma pergunta não são anunciadas; hoje só o sino muda de cor e número.
  Conferir se o aviso "Aguardando sua resposta" entra como `role="alert"`/`status`.
- **A11Y-09 — Item atual da sidebar não é exposto.** `SiderNav.tsx` marca o item só pelo
  `selectedKeys` do `Menu` do antd, que vira classe; o `menuitem` não recebe `aria-current="page"`
  (nem `aria-selected`). Quem usa leitor de tela não sabe em que tela está. Confirmado no app pelo
  Playwright (`navegacao.spec.ts`).

## Lacunas do harness que estes cenários pedem

1. Playwright como devDependency, `playwright.config.ts` próprio (`workers: 1`) e o app sem
   `--hidden`.
2. `fake-claude.mjs` respondendo `--version` e `auth status` (H-1), e os comandos novos: desistir
   da chamada e seguir vivo (UI-WF-71), dois `ask_permission` juntos (UI-WF-72), `ask_permission`
   com comando escolhido pelo prompt (UI-WF-68, UI-FEED-15).
3. Helpers: `mainPage()`, `goto(rota)`, `setSize(w, h)`, `failIpc(canal)`/`restoreIpc(canal)`,
   `clipboard()`, `stubDialog()`.
4. Sementes da tabela "Sementes usadas" como funções sobre o MCP.

## Resumo de prioridades

- **P0 (49):** criar, rodar, acompanhar, responder, recusas de exclusão, salvar sem perder edição,
  contadores e ao vivo.
- **P1 (61):** erros de IPC, mudança de fora, teclado, filas, estados menos comuns.
- **P2 (18):** larguras, menus de contexto, casos de borda.
- **Devem falhar hoje:** UI-WF-03 (APP-26), UI-WF-68 (WF-05), UI-WF-71 (WF-01), UI-WF-72 (WF-04),
  UI-WF-74 (WF-11), UI-WF-82 (WF-07), UI-FEED-09 (WF-18).

## Implementação

Playwright `_electron` sobre o build em `out/` (`playwright.config.ts`, pasta `ui-tests/`). Rodar:
`node scripts/run-tests.mjs ui [--coverage] [-- ui-tests/<arquivo>.spec.ts]`. Infra:
`ui-tests/app.ts` (`setupPamis()`: app isolado e visível, MCP, `goto`, `setSize`,
`failIpc`/`restoreIpc`, `clipboard`, `stubOpenDialog`, `sql`, `calls`), `ui-tests/seeds.ts`
(sementes pelo MCP) e `ui-tests/coverage.ts` (cobertura JS do renderer convertida pelos sourcemaps
para `coverage/ui/coverage-final.json`). O H-1 está resolvido: o Claude falso responde `--version`
e `auth status` (o arquivo `sem-login` em `PAMIS_E2E_DIR` simula a sessão vencida). Sem `xvfb`
nesta máquina, a janela abre no display do usuário.

Rodada completa (`node scripts/run-tests.mjs ui --coverage`): **149 testes, 110 verdes, 39 vermelhos
de achado aberto, 0 regressões**. Cobertura do renderer só pela UI (`node scripts/coverage-report.mjs`):
C1 Notas e desenho 63,0%, C2 Timer 78,0%, C3/C4 Workflows e Times 85,1%, Feed 100%, Telas de
Workflows/Times 88,1%, Shared 85,9%, Renderer e preload 41,2%.

Vermelho = afirma o comportamento certo e falha pelo achado do id (lista em
`scripts/known-failures.json`). Nenhum teste usa `skip`, `fixme` ou `test.fail`.

### Navegação (`ui-tests/navegacao.spec.ts`)

| Cenário | Teste | Estado |
| --- | --- | --- |
| UI-WF-01 | sidebar leva às quatro telas, na ordem do grupo Automação | verde |
| UI-WF-01 | item da sidebar da tela atual é exposto como página atual | vermelho [A11Y-09] |
| UI-WF-02 | rota antiga de agente redireciona para o catálogo com a query | verde |
| UI-WF-03 | rota desconhecida mostra aviso com caminho de volta | vermelho [APP-26] |
| UI-WF-03 | execução com id inválido diz que não existe | verde |
| UI-WF-04 | paleta Ctrl+K abre telas, fila do time e execução só pelo teclado | verde |

O item do Feed com `route` arbitrária não pode ser semeado: o `feed publish` do MCP não aceita
`route`. O APP-26 é exercido pelo hash direto.

### Central e modal Rodar (`ui-tests/workflows.spec.ts`)

| Cenário | Estado |
| --- | --- |
| UI-WF-05, 06, 07, 09, 10, 11, 12, 13, 21, 22, 23, 24, 25, 26, 27 | verde |
| UI-WF-06 (Rodar desligado do editor expõe o motivo) | vermelho [A11Y-03] |
| UI-WF-09 (opções do filtro Time têm o nome do time) | vermelho [A11Y-11] |
| UI-WF-15 (falha em `workflowRun:list` derruba só a aba) | vermelho [UI-102] |
| UI-WF-20 (mensagem, entrada e prompt) | verde |
| UI-WF-20 (Rodar abre a execução criada) | vermelho [UI-101] |
| UI-WF-20 (campo Entrada tem o rótulo Entrada) | vermelho [A11Y-10] |
| UI-WF-08 | não implementado: desligar o MCP pela tela derruba o MCP que o teste usa para semear |
| UI-WF-14, 16 | não implementado (P2) |

### Editor (`ui-tests/workflow-editor.spec.ts`)

| Cenário | Estado |
| --- | --- |
| UI-WF-30, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 46, 47 | verde |
| UI-WF-31 (ligar nós pela alça) | vermelho [A11Y-02] (sem alça com seletor estável; pelo teclado é A11Y-01) |
| UI-WF-33 (Título e Prompt do painel têm rótulo) | vermelho [A11Y-10] |
| UI-WF-34 ("Não salvo" anunciado como status) | vermelho [A11Y-04] |
| UI-WF-38 (voltar pelo histórico com o aviso aberto pergunta) | verde (UI-103 corrigido no #1247) |
| UI-WF-42 (nó com foco tem nome acessível) | vermelho [A11Y-12] |
| UI-WF-44 | não implementado: precisa ligar nós pela alça (A11Y-02) e o "Limite de voltas" não tem nome (A11Y-10) |
| UI-WF-45, 48, 49, 50 | não implementado (P2/visual) |

UI-WF-35 usa `/etc`: com `~/.ssh` o zod recusa antes ("precisa ser um caminho absoluto").

### Execução (`ui-tests/execucao.spec.ts`)

| Cenário | Estado |
| --- | --- |
| UI-WF-60 a 67, 69, 70, 73, 75 a 81, 91, 93 | verde |
| UI-WF-68 | vermelho [WF-05] (a regra sai `Bash(python3:*)`) |
| UI-WF-71 | vermelho [WF-01] |
| UI-WF-72 | vermelho [WF-04] |
| UI-WF-74 | vermelho [WF-11] |
| UI-WF-82 | vermelho [WF-07] |
| UI-WF-79 (filtro de estado anuncia o rótulo) | vermelho [A11Y-20] |
| UI-WF-83, 84, 90, 92 | não implementado (P2 ou [visual: usuário]; o 92 contaria leituras por evento, instável) |

Divergências do texto acima, testadas pelo que o código e o `CLAUDE.md` dizem: no UI-WF-65 o
`close()` passa pelo `before-quit`, que cancela (a run sai Cancelada; Falhou é só no crash); no
UI-WF-67 o Claude falso não aplica `--allowedTools`, então o teste confere a regra no argv da
execução seguinte.

### Feed (`ui-tests/feed.spec.ts`)

| Cenário | Estado |
| --- | --- |
| UI-FEED-01 a 08, 10 a 15 | verde (o 15 mede geometria; o visual é do usuário) |
| UI-FEED-09 | vermelho [WF-18] |

No UI-FEED-08 a confirmação conta só os apagáveis ("Apagar 3 itens do Feed?") e avisa da pergunta
que fica.

### Times (`ui-tests/teams.spec.ts`)

| Cenário | Estado |
| --- | --- |
| UI-TIME-01 a 12, 14 a 22, 24 | verde (04 sem o ciclo pela alça; 18 sem a nota de cadeia interrompida; 22 sem a faixa dos campos numéricos) |
| link das tarefas do card trata o singular | vermelho [A11Y-06] |
| membro do organograma é anunciado como Líder ou Membro com o cargo | vermelho [A11Y-31] |
| campo Nome do modal Novo time e campos da Configuração têm nome | vermelho [A11Y-32] (2 testes) |
| tarefa da fila do time é um link alcançável pelo teclado | vermelho [A11Y-33] |
| UI-TIME-13, 23 | não implementado (P2) |

### Agentes e Skills (`ui-tests/agentes.spec.ts`, `ui-tests/skills.spec.ts`)

| Cenário | Estado |
| --- | --- |
| UI-AG-01 a 08 | verde |
| Carregar a versão nova enquanto digita fica com a versão de fora (UI-AG-04) | verde (UI-301 corrigido no #1247) |
| UI-AG-09 (ao vivo) | verde |
| falha ao ler skills fica na aba Skills (UI-AG-09) | vermelho [UI-302] |
| editor de instruções do agente é uma caixa de texto com nome | vermelho [A11Y-30] |
| UI-SK-01, 02, 03, 04, 06 | verde |
| editor do corpo da skill é uma caixa de texto com nome | vermelho [A11Y-30] |
| UI-SK-05 | não implementado (P2; arrastar skill no editor) |

### Áreas críticas (H5/H9 de `cenarios-e2e-areas-criticas.md`)

| Cenário | Arquivo | Estado |
| --- | --- | --- |
| NOT-02 sem edição pendente: o editor recarrega o que o agente gravou | `tarefa-notas.spec.ts` | vermelho [APP-01] |
| NOT-02 com edição pendente: aviso com Recarregar / Manter as minhas | `tarefa-notas.spec.ts` | vermelho [APP-01] |
| NOT-05 traço do usuário não apaga o desenho do agente | `tarefa-notas.spec.ts` | vermelho [CORE-01] |
| NOT-06 esvaziar o desenho apaga o PNG; save atrasado não recria | `tarefa-notas.spec.ts` | vermelho [CORE-15] (2 testes) |
| NOT-09 apagar a task apaga imagem e PNG | `tarefa-notas.spec.ts` | vermelho [CORE-08] |
| BKP-02 restaurar pela tela | `backup.spec.ts` | verde |
| BKP-06 banco truncado é recusado | `backup.spec.ts` | verde |
| BKP-06 snapshot sem desenhos / imagem adulterada | `backup.spec.ts` | vermelho [CORE-10] (2 testes) |
| BKP-07 | — | não implementado: o gatilho é o push ao Jira, que pede o servidor Jira falso (H6) |
| APP-05 renderer cai, recarrega e o MCP segue | `app-ciclo.spec.ts` | verde |
| APP-05 quedas seguidas avisam o usuário | `app-ciclo.spec.ts` | vermelho [APP-22] |
| APP-06 timer do agente com a janela na bandeja mostra o float | `timer.spec.ts` | vermelho [APP-14] |
| (extra) fechar a janela com timer mostra o float; voltar esconde | `timer.spec.ts` | verde |
| TAR-10 sessão órfã fecha no último sinal de vida e avisa no Feed | `timer.spec.ts` | vermelho [APP-05] [CORE-02] |
| MCP-06 modo de permissão vale na requisição seguinte | `mcp.spec.ts` | verde |

### Achados novos desta rodada

Confirmados no app rodando e na causa em `src/`; já em `scripts/known-failures.json`.

- **UI-101** — Rodar pela central e pelo editor não abre `/workflows/runs/:id` (doc 18 promete);
  só `TaskWorkflow.tsx` navega. `pages/WorkflowsPage.tsx:132-145`, `WorkflowEditorPage.tsx:608-618`.
- **UI-102** — Falha em `workflowRun:list` derruba a central inteira: `useWorkflows.ts:18-21`
  carrega workflows e execuções num único `Promise.all`.
- **UI-103** — Voltar pelo histórico com o aviso de conflito aberto sai do editor sem perguntar
  (`useLeaveGuard.tsx:88-95`; doc 18 promete o caminho).
- **UI-301** — Perda de dados no agente/skill: com o aviso "mudou fora desta tela" aberto durante a
  digitação, "Carregar a versão nova" desbloqueia a gravação e remonta o editor, que grava a
  edição pendente por cima da versão de fora (`useRemoteChanges.ts:63-70`, `AgentPage.tsx:144-147`,
  `TaskNotesEditor.tsx:119-130`).
- **UI-302** — Falha em `skill:list` derruba a tela Agentes e Skills inteira
  (`CatalogPage.tsx:80-81`, `useLiveLoad.ts:73`).
- **A11Y-10** — `Form.Item` sem `name`/`htmlFor`: Entrada do Rodar (`RunWorkflowModal.tsx:183-194`),
  Título, Prompt, Agente, Prazo e Limite de voltas (`WfProps.tsx:136-148`), Pasta e Time
  (`WfOptions.tsx:137`) ficam com o placeholder como nome.
- **A11Y-11** — Opções do filtro Time com label JSX são lidas pelo valor ("global", "1")
  (`WorkflowsPage.tsx:309-310`).
- **A11Y-12** — Nó do canvas com foco (`group` do xyflow) sem nome; o `aria-label` está num div
  interno (`WfNode.tsx:337`).
- **A11Y-20** — Filtro de estado das Execuções anuncia o código (`rodando`, `ok`)
  (`RunsTab.tsx:207-217`); os Selects Origem e Status do Feed têm o mesmo padrão.
- **A11Y-30** — Editor Tiptap sem papel de caixa de texto nem nome (`TaskNotesEditor.tsx:62-63`):
  Instruções, Corpo e notas.
- **A11Y-31** — Nó do organograma sem nome acessível (`OrgNode.tsx:60-62`).
- **A11Y-32** — Campos do time sem rótulo: `NewTeamModal.tsx:56-63`, `TeamConfigTab.tsx:104-129`.
- **A11Y-33** — Tarefa da Fila e workflow da Entrada são `Typography.Link` sem `href`: não são
  links nem entram no Tab (`TeamWorkTabs.tsx:95-98`, `TeamEntryTab.tsx:183`).
