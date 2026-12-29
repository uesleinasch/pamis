# ADR 0005 — Modo código no servidor MCP

- Status: aceito
- Data: 2026-12-12

## Contexto

O servidor MCP da Pamis tem dezenas de ferramentas com descrições longas em pt-BR. O cliente
carrega a lista inteira no contexto de toda sessão, e cada passo de um trabalho (ler a task, abrir
a sessão, gravar o checkpoint) é uma chamada separada, com a resposta inteira voltando ao modelo.

O guia da Cloudflare "Build a Code Mode MCP server" propõe outro caminho: o modelo escreve um
script que chama as ferramentas como funções, num sandbox, e só o resultado final volta. Com uma
API grande, o guia usa duas ferramentas (busca na documentação e execução), não uma só.

Restrições da Pamis:

- Os passos de workflow dependem dos nomes das ferramentas: `--allowedTools` por ferramenta,
  `--permission-prompt-tool mcp__pamis__ask_permission`, `currentMcpTool`.
- O cliente do usuário tem permissões salvas (`mcp__pamis__*`), prompts (`/mcp__pamis__retomar`) e
  instruções que citam ferramentas pelo nome.
- O sandbox roda dentro do app Electron empacotado (asar, perfil AppArmor preso a
  `/opt/TickTask App`), sem dependência nativa nova.

## Decisões

| # | Tema | Decisão |
| --- | --- | --- |
| D1 | Arquitetura | Modo **adicional**, na rota `/mcp/code` do mesmo servidor HTTP (mesma porta, mesmo Bearer, mesmo `confirmStore`, mesmo `X-Pamis-Client`). `/mcp` não muda. |
| D2 | Quem escolhe | `codeMode` no `mcp-config.json` (padrão `false`). A ponte stdio lê no `initialize` e fica na rota até o processo dela morrer. HTTP direto escolhe pela URL. O registro `pamis` não muda. |
| D3 | Token de passo | `/mcp/code` responde 403 a token de passo. Passos de workflow seguem em `/mcp`: com `execute`, liberar uma ferramenta seria liberar todas, e o `ask_permission` deixaria de proteger. |
| D4 | Sandbox | QuickJS em WebAssembly (`quickjs-emscripten-core` + `@jitl/quickjs-singlefile-cjs-release-sync`, wasm embutido no JS). `node:vm` não isola; `isolated-vm` é nativo (ABI do Electron); `utilityProcess` + `vm` isola o processo, não o código. |
| D5 | Linguagem | JavaScript (corpo de função `async`). Os tipos são só documentação; nada é transpilado. |
| D6 | Ferramentas do modo | `api_search` (declarações TypeScript) e `execute` (roda o script). Nada mais na lista. |
| D7 | Ponte para as ferramentas | Um `McpServer` interno de `createMcpServer` com o mesmo caller e cliente, ligado por `InMemoryTransport` a um `Client` do SDK. `pamis.<nome>` = a ferramenta de mesmo nome, mesmos argumentos. |
| D8 | Tipos | `tools/list` do servidor interno (JSON Schema que o SDK gera do zod) → declaração TypeScript por um impressor próprio e puro (`apiTypes.ts`). Ferramenta nova aparece sozinha. |
| D9 | Confirmação | `needs_confirmation` vira exceção, e o `confirm_token` emitido numa execução não vale na mesma execução (`confirmScope.ts`). Confirmar é sempre outro `execute`, depois de mostrar o preview ao usuário. |
| D10 | Limites | 120 s de relógio (até 600), 5 s de CPU, 64 MB, 50 chamadas, código até 20 000 caracteres, saída até 24 000, log até 4 000 caracteres e 200 linhas, 3 imagens, 4 execuções ao mesmo tempo (`limits.ts`). |
| D11 | Modo de permissão | `codeModePermission` no `mcp-config.json`: `perguntar` (padrão) ou `automatico`. Em `perguntar`, `execute` só chama ferramentas de leitura e `execute_write` chama todas; o usuário libera `execute` no cliente uma vez e aprova cada `execute_write`. Em `automatico`, só `execute`, chamando todas. Classificação num lugar só (`toolAccess.ts`, testada contra o `tools/list`); ferramenta mista separada por `action` quando dá; o desconhecido é escrita. O servidor decide pela config a cada requisição; o cliente vê a lista nova na próxima sessão. |

## Ajustes durante a execução

- **Pilha de 128 KB, não 1 MB.** Os frames do wasm rodam na pilha nativa do V8; acima de ~256 KB
  ela estoura antes da do QuickJS. O estouro vira `script_error` "stack overflow".
- **Sandbox em `worker_threads`** (subtarefa extra, feita antes de abrir a rota). O plano previa o
  QuickJS no main com o interrupt handler cortando CPU. Medido na S1: o handler só roda a cada
  ~10 000 passos, e um laço com operação nativa pesada por volta travou o main por 78 s e 200 s.
  Cada execução agora roda num worker novo (`worker.ts`); o main guarda chamadas, logs e relógio e
  encerra o worker no prazo ou quando uma fatia de CPU passa do limite mais `cpuGraceMs`. Os
  workers do Electron não leem o `app.asar`, então o worker é um bundle autocontido importado com
  `?modulePath` e iniciado com `eval: true`. O `e2e/sandbox-electron.test.ts` roda a suíte do
  sandbox no binário do Electron do repositório.
- **Imagens.** `read_drawing` e `read_page` devolvem ao script a referência `pamis-image:N`, não os
  bytes; se ela aparecer no `return`, a imagem vai junto na resposta do `execute` (até 3).
- **Instruções.** O `initialize` de `/mcp/code` é um preâmbulo mais o texto clássico inteiro
  (`codeMode/instructions.ts`), e os cinco prompts existem nos dois modos com um sufixo; um teste
  confere que os textos só citam ferramentas, parâmetros e métodos `pamis.*` que existem.
- **Modo de permissão (D11, #1232).** Acrescentado depois da S4: com só `execute`, aprovar a
  ferramenta no cliente aprovava qualquer gravação. A escrita barrada no `execute` lança `forbidden`
  antes de chegar à ferramenta (`readOnlyApi`), e o índice do `api_search` marca leitura ou escrita.
  `manage_teams` ficou toda escrita porque `get` com `entity=entry` grava a lista de entrada.

## Consequências

- Uma sessão em modo código carrega duas ferramentas em vez da lista inteira e junta passos
  dependentes num script só.
- **Permissões do cliente.** No modo código o cliente vê `mcp__pamis__api_search`,
  `mcp__pamis__execute` e, em `perguntar`, `mcp__pamis__execute_write`; regras salvas como
  `mcp__pamis__get_task` deixam de casar. Em `perguntar`, aprovar `execute` aprova só leitura; em
  `automatico`, aprova qualquer ferramenta que o script chame. As confirmações do servidor
  continuam nos dois: `delete_*` e as demais operações com `confirm_token` sempre param o script,
  mas no `automatico` é o modelo quem repete com o token, sem aprovação do usuário.
- O `bulkThreshold` conta por chamada: um laço de 20 `update_task` não pede confirmação (como 20
  chamadas no modo clássico); o teto de 50 chamadas limita o estrago.
- Cada chamada dentro do script tem os efeitos de sempre (`recordOperation`, `tasks:refresh`,
  sync), então 50 escritas num script emitem 50 `tasks:refresh` mais juntas no tempo.
- Tempo esgotado com chamada em andamento: o handler real não é cancelável e termina sozinho; a
  resposta marca a chamada como `pending` e avisa para conferir antes de repetir.

## Pendente

- **Verificação no `.deb` instalado** (asar + AppArmor em enforce): o e2e roda `out/` sem asar; o
  carregamento do wasm de dentro do `app.asar` foi conferido na S1, antes da mudança para o worker,
  mas o `execute` ponta a ponta no pacote instalado ainda não.
- **Medição do risco de rajada** (50 `update_task` num script): não medida. Não há agrupamento de
  `tasks:refresh` por execução; se a tela engasgar, vira subtarefa nova do épico.
- Fora do escopo: modo código para passos de workflow, tipos de retorno (`outputSchema`),
  transpilar TypeScript e timers dentro do script.
