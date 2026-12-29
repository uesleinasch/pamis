# Configurações — `/settings`

`src/renderer/src/pages/SettingsPage.tsx` (navegação, cabeçalho e conteúdo) + uma seção por
arquivo em `src/renderer/src/components/settings/`. Desenho no guia (§8 "Configurações") e no
protótipo (rota `#ajustes`).

## Função

Preferências do app e as integrações (Notion, Google, Jira, servidor MCP, ditado com o Handy). Acessível pelo
item **Configurações** no rodapé da sidebar.

## Estrutura

```
┌ [Buscar configuração]  ┬ [▣] Título  (● estado)                         ┐
│ APLICATIVO             │ frase do que a seção faz                       │
│ ⚙ Geral                │ ┌ Card "Inicialização" ───────────────────┐    │
│ ◐ Aparência            │ │ Título da linha          [Switch]       │    │
│ ⇄ Fluxo de trabalho    │ │ descrição curta                         │    │
│ ◔ Feed                 │ │                                         │    │
│ ▣ Terminal             │ ├─────────────────────────────────────────┤    │
│ ▦ Arquivos             │ │ ...                                     │    │
│ ▤ Backup               │ │                                         │    │
│ INTEGRAÇÕES            │ │                                         │    │
│ 📖 Notion            ● │ │                                         │    │
│ ☁ Google             ● │ └─────────────────────────────────────────┘    │
│ 🔌 Jira              ● │                                    até 780px  │
│ ⎓ Servidor MCP       ● │                                                │
│ 🎙 Ditado (Handy)     ● │                                                │
│ ⓘ Sobre                │                                                │
└────────────────────────┴────────────────────────────────────────────────┘
```

- **Navegação** de 232px, fixa ao rolar: `Input` "Buscar configuração" (filtra por nome e
  palavras-chave, como "tema", "worklog" ou "porta") e `Menu` agrupado em **Aplicativo**, **Integrações**
  e Sobre. Integração leva um `Badge` de estado (conectado/rodando, desligado, falha), com o texto no
  tooltip. Abaixo de `md` a navegação vira um `Select` agrupado.
- A seção aberta persiste em `localStorage` (`settings.section`, via `usePersistedState`). `?section=<id>` na rota abre a seção pedida e sai da URL (usado pelo aviso de marca, pelo Configurar o Feed do painel e pelo atalho da seção Feed para Fluxo de trabalho), o que funciona também com a página já aberta.
- **Cabeçalho da seção** (`SettingsHeader`): ícone em quadrado `colorPrimaryBg`, título, `Tag` com o
  ponto do `Badge` (integrações) e uma frase do que a seção faz.
- **Conteúdo** com largura máxima de 780px, dentro do `PageContainer` e de um `RegionBoundary` por
  seção. Enquanto os estados carregam (`notionGetConfig`, `gcalGetStatus`, `jiraGetStatus`,
  `mcpGetStatus`, `appGetAutostart`, `handyGetStatus` em paralelo), aparece um `Spin`; a navegação já está lá.
- A página é dona dos estados e os repassa às seções com um callback de mudança. Por isso o ponto
  na navegação muda no mesmo instante em que a seção conecta ou desliga algo.

## Peças compartilhadas (`components/settings/`)

| Peça | Papel |
| --- | --- |
| `SettingsCard` | `Card` pequeno com título, que agrupa linhas relacionadas ("Inicialização", "Servidor") |
| `SettingRow` | título e descrição à esquerda, controle à direita (`Switch`, `Input`, botão); quebra para baixo quando falta espaço; `vertical` põe o controle embaixo |
| `SettingsHeader` | cabeçalho da seção, descrito acima |
| `Kbd` / `KeyCombo` (`components/shell/Kbd.tsx`) | teclas em `<kbd>` mono com borda (guia §11) |
| `ShortcutRow` | linha de atalho global: `KeyCombo`, `Tag` "Inativo" e o botão **Definir atalho** que grava a combinação; usada pela captura rápida e pelo ditado |
| `SetupGuide`, `GuideLink`, `GuideField` (`SetupGuide.tsx`) | guia de configuração das integrações, descrito abaixo; link externo com ícone e rótulo de campo dentro do passo |
| `settingsStatus.ts` | puro e testado: estado de cada integração, `STATUS_BADGE`, tipo `NotionConfig`, `errorMessage` (tira o prefixo `Error invoking remote method…`) |

### `SetupGuide`

`Steps` vertical do antd. Cada passo é **manual** (botão "Marcar como feito" / "Desmarcar"; os ids
ficam no `localStorage` sob a chave da seção) ou **automático** (`autoDone`, derivado do estado
real — ex.: credenciais salvas, conta conectada). Passo manual antes de um automático já feito conta como
feito e perde o botão: com a integração conectada, o guia abre concluído mesmo sem nada salvo no
`localStorage`. O **primeiro passo não feito** é o atual
(`process`); os feitos ficam `finish`. O conteúdo de todos os passos fica aberto, com os campos
dentro do passo (largura até 420px). Avisos são `Alert` (`warning`/`info`). Lógica em
`stepProgress.ts` (pura, testada).

Sem a integração conectada, o guia fica num card "Configurar a conexão". Conectada, ele vai para um
`Collapse` fechado abaixo dos cards, para trocar credenciais. Mensagens de resultado usam
`App.useApp().message`; ações destrutivas (limpar, desconectar) passam por `Popconfirm` que diz o
que sai da Pamis e o que continua no serviço.

## Seções

### Geral

- Card **Inicialização**: `Switch` "Iniciar a Pamis com o sistema". Se o sistema recusar, aviso
  de erro; senão, aviso de confirmação.
- Card **Janela e bandeja**: "Fechar a janela não encerra o app" (`Tag` "Comportamento fixo") e
  **Captura rápida** numa linha só: o atalho atual em `KeyCombo` e o botão **Definir atalho**.
- **Definir atalho** põe o botão em modo de gravação ("Pressione as teclas…", `aria-pressed`, a
  descrição da linha vira a instrução); a próxima combinação com dois modificadores (ex.:
  Ctrl+Shift) ou Super, mais uma letra, número, F1–F12, Espaço ou seta, vira o atalho
  (`acceleratorFromEvent` em `shared/accelerator.ts`, puro e testado). Um modificador só (Ctrl+C,
  Alt+F4) e combinações do sistema (Ctrl+Shift+C/V/Z…) são recusados: a descrição fica vermelha com
  a regra. `Esc`, `Tab` ou sair do botão cancela; o resultado é anunciado numa região `aria-live`.
  Se o atalho salvo não está valendo, uma `Tag` de aviso "Inativo" pede para definir de novo.
- Definir faz o necessário sozinho, sem explicar o mecanismo ao usuário. Em X11 o main troca o
  registro no `globalShortcut` (se o sistema recusar, volta ao anterior e mostra o erro). No GNOME
  com Wayland o Electron não consegue registrar atalho global, nem pelo portal; aí o main grava um
  atalho personalizado do GNOME pelo `gsettings` (`gnomeKeybinding.ts`, puro e testado com um
  `gsettings` falso: caminho próprio `crafytask-capture`, sem mexer nos outros atalhos), cujo
  comando abre o app com `--quick-capture` (a instância aberta recebe pelo `second-instance`; se o
  app estiver fechado, ele sobe escondido e abre só a captura). "Ativo" no GNOME quer dizer que a
  combinação e o comando de lá batem com os de agora. O atalho fica em `app_prefs` (linha `app`,
  `shared/appPrefs.ts`; IPC `prefs:getApp`/`prefs:setCaptureShortcut`).

### Aparência

`AppearanceSection.tsx`, lendo e gravando pelo `useThemeSettings()` (as preferências `ticktask:theme`
e `ticktask:density` do `localStorage`; o evento `storage` leva a troca às outras janelas).

- Card **Tema**: três opções em grade (`.ct-theme-grid`, mínimo 150px por coluna), cada uma um botão
  com `aria-pressed`, miniatura e ícone + rótulo: **Seguir o sistema** (`Monitor`, padrão), **Claro**
  (`Sun`) e **Escuro** (`Moon`). A miniatura é montada da `PALETTE` de `theme/tokens.ts` (fundo,
  sidebar, superfície e primário suave do tema; a de "Seguir o sistema" corta na diagonal entre o
  fundo claro e o escuro), sem hex no componente. A opção ativa ganha a borda primária.
- Card **Densidade**: `Segmented` Confortável/Compacta.

As mesmas opções de tema estão no menu de aparência do header e na paleta de comandos
(`components/shell/themeOptions.ts`, a lista compartilhada).

### Fluxo de trabalho

`WorkflowSection.tsx`. Os números que o app usava fixos, guardados no banco (tabela `app_prefs`, uma
linha JSON) pelo main: regras e padrões em `shared/workflowPrefs.ts` (puro, testado), gravação em
`main/workflowPrefsStore.ts`, IPC `prefs:getWorkflow`/`prefs:setWorkflow`. Cada mudança é salva na
hora (número ao sair do campo ou com Enter) e o main avisa todas as janelas
(`prefs:workflowChanged`); o renderer lê por `lib/workflowPrefs.ts`. Valor fora da regra é recusado
e o campo volta ao valor salvo; a jornada é arredondada à meia hora e os níveis ao minuto. Enquanto
as preferências carregam, a seção mostra um `Spin`; se a leitura falhar, um `Alert` de erro.

- Card **Plano do dia**: **Jornada diária** (`InputNumber` 1–16 h, passo de meia hora; padrão 8) e
  **Semana começa em** (`Segmented` Domingo/Segunda; padrão segunda). A jornada é a base da barra de
  carga de Hoje e do calendário; o início da semana vale para Hoje, o calendário e a revisão.
- Card **Time leak**: **Níveis de alerta** (três `InputNumber` Âmbar/Laranja/Vermelho em minutos,
  crescentes; padrão 30, 60 e 120), usados pela tabela, pelos cards e pelo calendário; **Repetir o
  aviso a cada** (5, 10, 15 ou 30 min). O aviso do sistema começa no nível laranja; ao abrir o app
  ou mudar essas preferências com um timer rodando, o passo atual é só registrado, sem aviso.
- Card **Calendário**: **Faixa de horas da grade**, dois `Select` de hora cheia (início 00–23, fim
  01–24, o fim depois do início; padrão 00:00–24:00).
- Card **Avisos de prazo**: um `Switch` por aviso (véspera, no dia a partir das 9h, 15 minutos
  antes e na hora). O main confere a cada minuto (`pickDueNotifications`).
- Card **Notas**: **Enviar notas ao Notion a cada** (30 s, 1 min ou 5 min; padrão 1 min), o
  envio automático das notas da tarefa aberta.

### Feed

`FeedSection.tsx`. Grava em `feedSystemNotices` das mesmas preferências de Fluxo de trabalho
(`prefs:setWorkflow`, salva na hora); o `feedService` lê a preferência ao publicar e decide se
também mostra a notificação do sistema. Mesmos estados de carregando e erro do Fluxo de trabalho.

- Card **Notificação do sistema por origem**: um `Switch` por origem (Workflow `Waypoints`, Time
  `UsersRound`, Prazo `CalendarClock`, Integrações `RefreshCw`, MCP `Cable`, Sistema `Monitor`),
  com o que cada uma publica; todos ligados por padrão. Linha fixa **Sempre no Feed** (`Tag`
  "Comportamento fixo"): desligar só cala o aviso do sistema, o item continua no Feed.
- Card **Guardar no Feed**: a retenção (lidos e respondidos somem depois de 30 dias, não lidos e
  perguntas esperando ficam), só informativa, e **Abrir Fluxo de trabalho**, que leva aos avisos
  de prazo (`/settings?section=fluxo`).

O **Configurar o Feed** do painel do Feed abre esta seção por `/settings?section=feed`.

### Terminal

Card **Terminal embutido**: shell (`Input` mono, salva ao sair do campo ou no Enter; vazio usa o
`$SHELL`), `Switch` "Iniciar o timer no primeiro comando" e o atalho do painel (`Ctrl` + `'`).
Valores em `localStorage` (`lib/terminalPrefs.ts`).

### Arquivos

Card **Explorador de arquivos** com o `Switch` "Mostrar a aba Arquivos nas tarefas" (`FolderTree`,
`FilesSection`), ligado por padrão. Grava `showFilesTab` nas preferências de fluxo
(`prefs:setWorkflow`); desligado, a aba Arquivos some do detalhe de todas as tarefas (a aba Git
fica) e a descrição da linha diz isso. Ligar ou desligar dá a `message` "A aba Arquivos voltou às
tarefas." ou "A aba Arquivos saiu das tarefas.".

### Backup

`BackupSection.tsx` carrega o próprio estado (`backupGetStatus`); a página não o conhece.

- Card **Pasta de backup**: a pasta em mono, **Escolher pasta / Trocar** (diálogo do sistema) e
  **Fazer backup agora** (desabilitado sem pasta). A pasta fica em `userData/backup-config.json`.
- **Backup automático** (`Switch`, desabilitado sem pasta; `autoBackup` em `app_prefs`): o main
  confere 2 min depois de abrir e depois a cada hora; se não há snapshot de hoje na pasta (manual
  ou automático), cria um. Os automáticos ficam listados em `backup-config.json`
  (`autoSnapshots`) e só eles são podados, guardando os 14 mais recentes; backup feito à mão nunca
  é apagado. Ligar já confere na hora. Dois backups nunca rodam juntos, e restaurar espera o
  backup em andamento. Quando um automático termina, o main manda `backup:changed` e a lista
  recarrega. Regras em `backupPlan.ts` (`isAutoBackupDue`, `planAutoPrune`).
- O backup cria um snapshot `AAAA-MM-DD_HHMMSS/` na pasta: `ticktask.db` copiado com `db.backup()`
  (consistente com o app aberto, já inclui o WAL), `notes-assets/`, `drawings/`,
  `notion-config.json`, `mcp-config.json` e um `MANIFEST.txt` com as contagens e o sha256 de cada
  arquivo. O snapshot é montado em `.partial` e só ganha o nome final quando termina.
- Card **Backups nesta pasta**: `Table` do mais recente para o mais antigo (criado em, tarefas,
  projetos, tamanho, **Restaurar**). **Restaurar de outra pasta…** no cabeçalho do card aceita
  qualquer pasta com `ticktask.db`.
- Restaurar sempre passa por `backup:inspect` (abre o banco só leitura, roda `integrity_check` e
  confere o sha256 de cada arquivo do `MANIFEST.txt`; o erro vai por `message.error` e diz os
  arquivos; sem `MANIFEST.txt`, o título do confirm vira "Este backup não tem verificação de
  integridade. Restaurar mesmo assim?" e o botão, "Restaurar mesmo assim") e por um `modal.confirm` com as contagens, dizendo o que acontece (dados atuais para
  pre-restore, reinício) e o que não volta (conexão com o Google). Confirmado, o main copia e
  confere o snapshot em `userData/restore-staging/`, para MCP, agendadores, terminais e ditado,
  fecha o banco, troca os itens por `rename` (os atuais para `userData/pre-restore-<carimbo>/`,
  só as 3 mais recentes ficam) e reinicia com `app.relaunch()` (sem `--hidden`). Se a troca
  falhar, os dados antigos voltam.
- `Alert`s: o que vai no backup e o aviso de que ele contém a API Key do Notion e o token do MCP.
- O token do Google não entra: ele é cifrado pelo keyring do sistema e não abre em outra máquina.
- O mesmo formato é lido e gerado por `scripts/ticktask-backup.sh` (`backup`, `list`,
  `restore`), que funciona sem o app.

### Notion

- **Sem banco criado** → `SetupGuide` (`settings.notion.steps`):
  1. Criar a integração (link para `notion.so/my-integrations`).
  2. API Key + **Testar conexão** (salva antes de testar). Automático: feito quando há chave salva e
     o teste passou ou o banco já existe.
  3. Conectar a integração a uma página (⋯ → Conexões → Adicionar conexões) + aviso de que ela só
     enxerga páginas conectadas.
  4. Page ID opcional + **Criar banco GTD APP**. Automático: feito quando há `databaseId`.
- **Com banco** → card **Banco conectado**: id do banco em mono, última sincronização e **Abrir no
  Notion** (`app:openExternal`); `Switch` de auto-sync (salva na hora); **Sincronizar agora**;
  **Limpar** (com `Popconfirm` — só apaga o `notion-config.json`, nada no Notion). Abaixo, o
  `Collapse` "Guia de configuração e troca da API key" com os mesmos passos.
- Os antigos blocos azul/âmbar de ajuda no pé da página viraram o passo 3.

### Google

O app traz o próprio cliente OAuth, embutido no build da release a partir dos secrets
`GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` do GitHub (`MAIN_VITE_GOOGLE_CLIENT_*`; no dev, em
`.env.local`). Regras puras em `src/main/googleAccount.ts`.

- **Conta Google** — sem conexão: "Não conectado" e **Conectar com Google** (primário, `LogIn`),
  que pede a identidade e a agenda; desabilitado, com aviso, num build sem cliente embutido.
  Conectado: o e-mail (do `id_token`), "Conectado" ou "Conectado com cliente próprio" e
  **Desconectar** (`Popconfirm`: as tarefas já enviadas ficam na agenda).
- **Permissões** (conectado) — Agenda e Google Drive, cada uma com `Tag` "Permitida/Permitido"
  (`Check`) ou **Permitir**, que pede só aquele escopo com `include_granted_scopes`. Se a pessoa
  desmarca a permissão no Google, a tela avisa. Com o Drive permitido, a descrição diz que as notas
  vão para a pasta Pamis e **Abrir pasta** (`ExternalLink`) abre a pasta no navegador
  (`drive:rootUrl`, que cria a pasta se ela não existe).
- **Agenda Pamis** (conectado e com a agenda permitida) — `Switch` de auto-sync e
  **Ressincronizar**.
- `Collapse` **Avançado: usar um cliente OAuth próprio** — o `SetupGuide` (`settings.gcal.steps`)
  de antes, com Client ID/Secret no passo 5 e **Conectar com o cliente próprio** no 6. Abre sozinho
  num build sem cliente embutido, enquanto não há conta conectada. Trocar de cliente desconecta.
- O secret nunca volta ao renderer: o campo mostra `•••••••• (salvo)`.

### Jira

- Cards: **Conta** (site, e-mail, token e **Desconectar**), **Boards e consultas** (só conectado), **Destino das
  tasks importadas** e **Opções**. Desconectar passa por `Popconfirm`: saem site, e-mail, token e
  boards; as tasks importadas e as issues continuam.
- Autenticação por **site Jira Cloud + e-mail + API token** (Basic auth). O token vai para o
  `safeStorage`; o campo mostra `•••••••• (salvo)` e nunca volta ao renderer. Trocar site ou e-mail
  exige um token novo. "Salvar e testar" valida com `/myself`.
- **Boards**: "Carregar boards" (no cabeçalho do card) lista os boards do site agrupados por espaço (nome + chave; boards
  sem espaço, como os de usuário, vão para "Sem espaço" no fim); checkboxes escolhem quais
  alimentam o app.
- **Consultas JQL**: `Input.TextArea` em mono, uma consulta por linha, salva ao sair do campo
  (`jira:saveOptions` → `jqlQueries`, linhas vazias e repetidas descartadas). Cada consulta roda em
  `/rest/api/3/search/jql` e cobre projetos sem board na API Agile (Jira Work Management). Mais de
  1000 issues numa consulta falha a importação com aviso.
- **Importar agora**: traz as issues atribuídas a você nos boards marcados (abertas, ou concluídas
  nos últimos 30 dias) e as das consultas JQL, e mostra a contagem. Falha vira `message.error` com o motivo; com outra
  importação rodando, `message.info` "Já há uma importação do Jira em andamento.". Fica desligado sem board e sem
  consulta. Issue já concluída não vira task nova. Em
  re-importação atualiza nome e link; o prazo só quando a issue tem um (prazo local não é apagado).
- **Status separados**: a task guarda o status do Jira em `tasks.jira_status`, à parte do status
  local. A importação só atualiza o status Jira; mover a task na Pamis não mexe no Jira. O status
  no Jira muda pelo seletor "Jira" do card, da tabela e do detalhe.
- **Descrição**: a descrição da issue entra nas notas da task, e editar as notas atualiza a
  descrição no Jira.
- Excluir uma task importada não impede que ela volte na próxima importação; para tirá-la da
  frente, arquive.
- **Projeto por espaço**: "Projeto padrão" e uma linha por espaço conhecido (dos boards marcados e
  das issues já importadas, chave em mono), numa `Table` com um `Select` de projeto por linha. Task nova vai
  para o projeto do espaço, senão para o padrão; task já vinculada **sem projeto** recebe o do espaço
  na importação, mas uma task movida para outro projeto não é tocada. Mapeamento para projeto
  apagado é ignorado. Fica em `jira-config.json` (`spaceProjects`, chave do espaço → id).
- **Status inicial das tasks novas**: `Table` com os status vistos na última importação e um
  `Select` de status local (`StatusChip`) por linha. Só vale
  quando a importação cria a task. "Padrão da categoria" usa a categoria Jira (A fazer → Inbox, Em
  andamento → Executando, Concluído → Finalizada); uma escolha explícita vence.
- **Importação automática** (card Boards e consultas): 15 min / 30 min / 1 h (só roda com board escolhido ou consulta JQL).
- **Opções**: "Registrar o tempo no Jira (worklog)" e "Sincronizar tasks do Jira com o Notion"
  (opt-in: tasks do Jira só vão ao Notion se ligado, inclusive no sync em lote e no ressync após
  mudança de tag).
- **Worklog** (opt-in): ligar grava `worklogSince` (agora) em `jira-config.json`. A partir daí, cada
  sessão encerrada de 1 min ou mais (play/pause ou tempo manual) em task vinculada vira um worklog
  na issue (`adjustEstimate=auto`), e o id volta para `time_entries.jira_worklog_id`. Tempo anterior
  a ligar nunca é enviado. "Zerar" o timer apaga no Jira os worklogs que o app criou. Ajustar o
  total direto ("definir tempo total") não gera worklog — não há sessão para enviar.

### Servidor MCP

- Acima dos cards, o estado do registro no Claude Code (`stores/mcpRegistrationStore.ts`, o mesmo
  do aviso de marca). Ao abrir a seção, o main roda `claude mcp get crafytask` e `ticktask` com o
  binário resolvido do Claude Code (`mcp:legacyRegistration`). Com registro antigo: `Alert` `info`
  "O Claude Code ainda usa o nome antigo", com o nome em mono e o primário **Migrar para pamis**
  (`mcp:migrateRegistration`: adiciona `pamis` e depois remove o antigo; mesma ponte, porta e
  token). Migrou: `Alert` `success` fechável "Claude Code migrado para pamis", lembrando os outros
  clientes MCP, e um `message.success`. Falhou: `Alert` `error` "Não foi possível migrar o
  registro" com o erro do CLI, o `claude mcp remove <nome> --scope user` para rodar à mão e
  **Tentar de novo**. Sem registro antigo (ou sem Claude Code instalado), nenhum alerta. O estado de
  migrado ou de falha vale até o app reiniciar.
- Card **Servidor**: `Switch` com o estado na descrição: "Desligado", `Rodando em 127.0.0.1:{porta}`
  ou a falha na porta (texto de erro); linha **Modo código** com `Switch` (`mcpSetCodeMode`, grava
  `codeMode` no `mcp-config.json`) e a ajuda "O assistente junta várias operações da Pamis num
  passo só. Vale na próxima sessão do cliente."; ao trocar, `message` de sucesso com a mesma
  ressalva (a ponte stdio escolhe a rota no `initialize`, então a sessão aberta continua no modo em
  que começou). Com o Modo código ligado (some quando desligado), linha vertical **Mudanças feitas
  pelo assistente** ("O que o assistente pode fazer sem perguntar. Vale na próxima sessão do
  cliente."): dois cartões de escolha (`OptCard` de `workflow/WfOptions.tsx`, `role="radiogroup"`,
  Enter/Espaço escolhem) — **Pedir aprovação (padrão)** (`ShieldCheck`) e **Automático** (`Zap`) —
  que gravam `codeModePermission` por `mcpSetCodeModePermission` e mostram um `message` "Pedir
  aprovação para mudanças." / "Automático." com a mesma ressalva; abaixo, em texto secundário com
  `Lock`, as travas que valem nos dois modos (pasta do sistema recusada como pasta de trabalho;
  workflows pedem permissão antes de apagar pastas ou mexer no histórico do git). Linha **Nome do
  servidor** com a `Tag` mono `pamis`.
- Card **Registrar no Claude Code**: o comando num bloco mono copiável (`Typography.Paragraph
  copyable`). O comando registra a **ponte
  stdio** (`mcp-bridge`), que lê o token de `mcp-config.json` a cada mensagem: ele não contém o
  token e continua valendo depois de regenerar.
- Linha **Contexto automático** (entre o comando e **Regenerar token**), com `Switch`
  (`mcpSetContextHooks`): põe e tira os hooks da Pamis no `~/.claude/settings.json` e mostra `message`
  "Contexto automático ligado/desligado. Vale na próxima sessão do Claude Code.". O estado
  (`McpStatus.contextHooks`) é lido desse arquivo ao abrir Configurações e depois de cada mudança; os
  hooks de outra pasta de dados (dev e app instalado) não contam nem são mexidos. Arquivo inválido não é
  tocado: ao ligar, o aviso de erro aparece na própria linha (`role="alert"`, ligado ao `Switch` por
  `aria-describedby`) e some na tentativa seguinte; ao desligar, vira `message` de erro. A linha
  funciona com o servidor desligado.
- **Regenerar** (perigo) pede confirmação dizendo o que acontece (o token atual deixa de valer e
  param os clientes configurados à mão por HTTP com ele) e o que não acontece (a ponte registrada
  continua, as tarefas não mudam).
- Falhas ao ler o estado de uma integração não derrubam a página: a seção mostra um `Alert` de erro e
  a navegação, o ponto vermelho "Erro ao ler". Enquanto carrega, nenhum ponto aparece.

### Ditado (Handy)

`HandySection.tsx`; o estado vem de `handy:getStatus` e do evento `handy:status` (progresso da
instalação, Handy fechado). Guia de uso em `docs/integracoes/handy.md`.

- Card **Handy**: sem instalação, "Handy não instalado" e **Instalar** (primário); instalando, o
  `Progress` do download e depois "Preparando…"; instalado, a versão em mono e **Procurar
  atualização**, que vira **Atualizar** (primário) quando há versão nova. Abaixo, o `Switch`
  **Ditado por voz**, desabilitado até instalar. Erros (download, assinatura, Handy fechado) num
  `Alert` no topo da seção.
- Card **Atalho**: linha **Ditar** com o mesmo gravador da captura rápida (`KeyCombo`, "Definir
  atalho", `Tag` "Inativo"). Recusa o atalho da captura, e a captura recusa o do ditado.
- Card **Modelo, microfone e idioma**: **Abrir o Handy**, só com o ditado ligado.
- O main (`handy.ts`; regras puras em `handyPlan.ts` e `minisign.ts`, testadas) baixa o AppImage
  oficial da última release, confere a assinatura minisign com a chave do updater do Handy, extrai
  com `--appimage-extract` em `userData/handy/app` (não precisa de FUSE) e roda o `AppRun` com
  `--start-hidden` (sem ele na primeira vez, para o onboarding do Handy). Antes de iniciar, grava no
  `settings_store.json` do Handy o método de colar `external_script`, apontando para
  `userData/handy/entregar.sh`: o script grava o texto em `userData/handy/inbox/`, que o main
  observa e entrega com `webContents.insertText` à janela em foco (o timer flutuante não conta);
  sem janela da Pamis em foco, vai para a área de transferência com um aviso.
- Atalho: no GNOME com Wayland vira atalho personalizado do sistema (caminho próprio
  `crafytask-dictation`) que roda `AppRun --toggle-transcription` (o Handy aberto recebe pela
  instância única); nos outros ambientes, o atalho vai para o binding do próprio Handy, que é
  reiniciado para valer.

### Sobre

Card **Aplicativo**: logo de 28px, "Personal Action & Mind Inbox System" e o link "O que mudou com o
nome novo", que reabre o aviso de migração (`BrandNoticeModal`).

Card **Versões** (`Descriptions`): Pamis (`app:getVersion`), Electron, Chromium e Node
(`window.electron.process.versions`) em mono, e o link da documentação (abre no navegador).

## O que falta

- O backup automático só roda com o app aberto (não há agendamento no sistema).
