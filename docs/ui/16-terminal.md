# Terminal embutido

Painel de terminal no rodapé da janela principal, por task ou por projeto, no estilo do VS Code. Cada task pode
ter um **diretório de trabalho** (`tasks.working_dir`) e um **comando inicial**
(`tasks.start_command`); o terminal abre nessa pasta e digita o comando. Pela tela, qualquer comando
inicial é aceito; pelo MCP (`create_task`/`update_task`), um comando git ou rm destrutivo
(`git push --force`, `git reset --hard`, `rm -rf`… — lista em `src/shared/dangerousCommand.ts`) é
recusado com "configure pela tela da task".

O projeto também pode ter um diretório (`projects.working_dir`, editado no detalhe do projeto). A
task sem diretório próprio **herda** o do projeto: o campo mostra o caminho com a etiqueta *do
projeto*, e **Alterar** grava um diretório só da task. Com diretório próprio e projeto com
diretório, o botão `↶` limpa o da task e volta a herdar. A regra é `effectiveWorkingDir`
(`shared/workingDir.ts`, testada), usada no renderer e no `terminal:create`. O comando inicial
continua sendo só da task. Pasta do sistema (`/`, `/etc`, `/usr`…), a pasta pessoal inteira e
`~/.ssh`, `~/.gnupg`, `~/.config` são recusadas ao gravar, na task e no projeto: o seletor mostra o
motivo num `message.error` e nada muda (regra em `src/main/protectedPaths.ts`). Trocar a pasta (ou o projeto) de uma task com execução de acesso total
na fila pede confirmação antes de gravar (ver [02-detalhe-da-tarefa.md](02-detalhe-da-tarefa.md));
o botão **Terminal** sem diretório passa pela mesma confirmação.

Toda sessão tem um **dono** (`TerminalOwner = { kind: 'task' | 'project', id }`): `terminal:create`
recebe o dono, e a sessão de projeto abre em `projects.working_dir`, sem comando inicial. O id da
sessão leva o tipo (`t12-1`, `p3-1`). Ao excluir, as sessões do dono morrem: `task:delete`,
`task:bulkDelete` e `delete_tasks` (`disposeTerminalsForTasks`), `project:delete` e o
`manage_structure` do MCP (`disposeTerminalsForProjects`, via `deleteProjectWithEffects`).

## Onde aparece

- **Detalhe da tarefa** — botão **Terminal** (`TerminalTaskButton`) nas ações do cabeçalho e o
  campo **Diretório de trabalho** (ver [02-detalhe-da-tarefa.md](02-detalhe-da-tarefa.md)).
- **Detalhe do projeto** — botão `SquareTerminal` no cabeçalho, ao lado do `⋯`, só quando o projeto
  tem diretório (tooltip "Terminal em {diretório}"). Abre ou foca a sessão do projeto; com ela já em
  foco, esconde o painel (`TerminalProjectButton`, `aria-pressed`).
- **Sidebar** — item **Terminais** no rodapé, em todas as rotas, com o número de sessões abertas.
  Alterna o painel; fica desabilitado sem sessão.
- **Atalho** `Ctrl + '` (a tecla à esquerda do 1; no teclado US é `` Ctrl + ` ``). É local do
  renderer, não `globalShortcut`, e funciona mesmo com o foco dentro do terminal.
- **Configurações → Geral → Terminal** — shell (vazio = `$SHELL`, PowerShell no Windows) e o
  toggle **Iniciar o timer no primeiro comando**. Os dois ficam em `localStorage`
  (`terminal.shell`, `terminal.autoTimer`).

## Painel (`components/terminal/TerminalPanel.tsx`)

O painel é escuro nos dois temas: fica dentro de um `ConfigProvider` com `buildTheme('dark', densidade,
'ct-term-theme')`, então botões, tooltips, menus e a confirmação do antd saem escuros mesmo no tema
claro. As cores vêm de `TERMINAL` em `theme/semantic.ts` (tirada de `PALETTE.dark`: fundo `sider`
`#15141D`, texto e cursor `text`, metadado `text3`, destaque `primary`, mais as 16 cores ANSI do
xterm, todas com contraste AA sobre o fundo menos o preto ANSI, que costuma ser cor de fundo;
testado em `contrast.test.ts`). O `<section>` leva a classe `ct-term-theme`, para o anel de foco e
outras variáveis `--ant-*` virem do tema escuro. As classes `ct-term-*`
de `main.css` leem essas cores por variáveis CSS postas no `<section>`. Fonte do xterm:
`FONT_FAMILY_TERMINAL`, Geist Mono para o texto e a **Symbols Nerd Font** empacotada para os ícones
de prompt, nvim e afins (área privada do Unicode), com a MesloLGS NF instalada como reserva. A view
só escreve o buffer inicial depois de carregar as duas (`document.fonts.load`), porque o xterm guarda
a largura de cada glifo na primeira medição; se a carga falhar, o terminal abre do mesmo jeito. Cada
ícone ocupa uma célula, então um desenho mais largo passa por cima da célula seguinte.

O menu do botão direito é um `Dropdown` do antd (`trigger: contextMenu`) e a confirmação de encerrar,
um `Modal`.

```
┌──────────────────────────────────────────────────────────────────────┐ ← alça (arrastar)
│ ▣ ● Front (1)                   ☰  ▤  [−] 130% [+]  +  ◫  ×  ⤢  ⌄ │
├───────────────────────────────┬──────────────────────┬───────────────┤
│ ~/repo $ npm run dev          │ ~/repo $ _           │ ┌ Front (1)   │
│ ...                           │                      │ └ Front (2)   │
│                               │                      │   API         │
└───────────────────────────────┴──────────────────────┴───────────────┘
```

Modelo do VS Code: os terminais vivem em **grupos**; um grupo é um ou mais terminais lado a lado.
As regras de grupo (criar, dividir, remover, separar, reiniciar no mesmo lugar, reconciliar com o
main) são puras, em `stores/terminalPanes.ts` (testadas).

- Irmão do `Content` em `components/shell/AppShell.tsx`; empurra o conteúdo para cima. Altura arrastável entre 120px e
  70% da janela, guardada em `terminal.height`.
- **Cabeçalho**: ícone, ponto de atividade e nome do terminal focado. **Duplo clique** no nome (ou
  botão direito → **Renomear**) troca o nome: Enter salva, Esc cancela, vazio volta ao padrão;
  **Restaurar nome** no mesmo menu também. O nome padrão é o da task ou do projeto; várias sessões do mesmo dono
  ganham `(n)`. O nome vive na sessão, no main (`terminal:customize`, até 60 caracteres), sobrevive à
  navegação e ao **Reiniciar**, e morre com a sessão.
- **Ir para a task** (`ListTodo`) / **Ir para o projeto** (`FolderKanban`), antes do tamanho da fonte: abre a tela
  do dono do terminal focado (`/task/:id` ou `/project/:id`), com o terminal ainda aberto. Em tela
  cheia, restaura o painel. Já na tela do dono, não navega: a rota e a query ficam como estão.
- **Abrir o diretório de trabalho** (`FolderOpen`), logo depois: abre no gerenciador de arquivos a pasta em
  que o terminal focado foi aberto (o tooltip mostra o caminho), não a pasta atual depois de um `cd`.
  Vale também com o processo encerrado. O renderer manda só o id da sessão (`terminal:openDirectory`);
  pasta apagada ou trocada por arquivo vira notificação de erro e nada abre. Falha do próprio
  gerenciador de arquivos não gera aviso: no Linux, a promessa do `shell.openPath` nunca resolve.
- **Tamanho da fonte** (`− 100% +`, num grupo com moldura, para não confundir com o `+` de novo
  terminal ao lado): muda de 10 em 10, de 70% a 200%, e vale para todos os terminais. 100% são 13px. Clicar no número volta a 100%; no limite, o botão
  desliga e o foco, se estava nele, passa para o número. Fica em `pamis:terminalZoom` (`clampTerminalZoom` em `lib/terminalPrefs.ts`, testada).
- Outros botões do cabeçalho: `+` abre outro terminal do dono focado (task ou projeto) num **grupo novo**; **Dividir**
  (`Columns2`) abre um terminal novo **no grupo focado**, à direita do focado; `×` encerra o
  terminal focado — pede confirmação se há processo rodando. Encerrar **não** desvincula o diretório
  do dono.
- **Lista à direita** (só com 2+ terminais): um item por terminal, na ordem dos grupos; terminais
  do mesmo grupo ficam ligados por `┌ ├ └`. O focado e os outros do grupo visível têm o fundo de hover da paleta;
  o focado com o texto mais claro. Cada item é focável (Enter ou Espaço foca o terminal). Clicar foca (e mostra o grupo); `×` (24px) aparece no hover e com foco; duplo clique
  renomeia. O menu do botão direito é o mesmo do cabeçalho (`TerminalSessionMenu.tsx`):
  Renomear, Restaurar nome, **Separar do grupo** (move o terminal para um grupo próprio logo depois),
  **Cor ▸** (a paleta `USER_COLORS`, ou "Sem cor": faixa de 2px à esquerda do item e cor do ícone)
  e **Ícone ▸** (um dos 12 do catálogo `shared/terminalTab.ts`). O main só aceita hex de 6 dígitos
  e ícone do catálogo (`normalizeTabColor`/`normalizeTabIcon`, testados). Ponto na cor de destaque = processo
  em foreground diferente do shell (consulta a cada 2s com o painel aberto). Riscado = processo
  encerrado; aí aparece **Reiniciar**, que troca a sessão no mesmo lugar do grupo. No cabeçalho, em
  janela estreita (abaixo de 576px), ele fica só com o ícone e os botões ficam sem espaço entre si, para sobrar largura ao nome.
  O nome completo aparece no `title`, junto da dica de renomear.
- Grupo dividido: cada painel tem um cabeçalho fino com ícone e nome (borda na cor de destaque no focado).
  Clicar num painel foca o terminal. As divisórias arrastam; cada painel fica com pelo menos 10% do
  grupo. As proporções valem enquanto o app está aberto.
- `⤢` (ou `Ctrl + Shift + '`) põe o terminal em **tela cheia**: cobre a janela inteira, inclusive
  a TitleBar (`fixed inset-0`). O mesmo botão (`⤡`) restaura. Esconder o painel sai da tela cheia.
- `⌄` (ou o atalho) esconde o painel sem matar nada.
- **Um xterm por sessão, sempre montado**: trocar de terminal, esconder o painel ou ir para tela
  cheia só esconde (`display: none`) os que não aparecem. Ao reaparecer, o xterm refaz o fit e se
  redesenha. Desmontar e reexibir a saída gravada quebrava TUIs como o Claude Code (tela
  alternativa, cursor posicionado). A reexibição dos ~200 KB guardados no main só acontece quando o
  renderer monta do zero (abrir o app com sessões vivas, recarregar a janela).

## Comportamento que não aparece no JSX

- Cada `TerminalView` fica dentro de um `RegionBoundary` ("terminal", com fundo de superfície no
  fallback): se o xterm quebra, só aquela sessão mostra "Esta área falhou"; "Tentar de novo"
  remonta a view, que repõe o buffer da sessão. O painel inteiro (`TerminalPanel`, no `AppShell`)
  tem outro boundary ("painel do terminal"): se a barra de abas quebra, o resto do app segue.

- As sessões vivem no **main** (`src/main/terminal.ts` + `terminalSessions.ts`) e sobrevivem à
  navegação e ao fechar a janela (que só esconde para o tray). Morrem ao **Sair** do app e quando
  a task ou o projeto dono é apagado (inclusive pelo MCP).
- **Shift + Enter** envia `ESC + CR` (o "Alt+Enter" dos terminais) em vez do CR puro que o xterm
  manda nas duas teclas. Claude Code e outras TUIs entendem como nova linha sem enviar; no zsh é o
  `self-insert-unmeta` (quebra a linha no buffer). Regra pura em `terminalKeys.ts` (testada).
- Clicar num link (hyperlink OSC 8, como os do Claude Code) abre a URL no navegador por
  `app:openExternal`, sem confirmação; o main só aceita `http(s)`. O padrão do xterm abriria uma
  janela vazia e o navegador receberia `about:blank`. URL em texto puro não vira link.
- O primeiro Enter de cada sessão de task inicia o timer da task se ele não estiver rodando e o toggle
  estiver ligado (sessão de projeto não tem timer); a notificação (`notification` do antd) oferece **Parar**.
- Diretório que deixou de existir ou shell configurado inválido viram notificação (`terminalNotices.ts`,
  registrada pelo painel com o `notification` de `App.useApp()`); o shell inválido cai
  no padrão do sistema.
