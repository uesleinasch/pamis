# Como contribuir

Contribuições são bem-vindas: correções, melhorias de documentação e novas funcionalidades.
Para mudanças grandes, abra uma [issue](https://github.com/uesleinasch/pamis/issues) antes,
para combinar a abordagem.

## Preparar o ambiente

```bash
git clone https://github.com/uesleinasch/pamis.git
cd pamis
npm install
npm run dev
```

O repositório se chamava `crafytask`. Um clone antigo continua funcionando: o GitHub redireciona o
endereço, e `git remote set-url origin https://github.com/uesleinasch/pamis.git` atualiza o remote.

O `npm install` roda o script `prepare`, que aponta o git para os hooks de `.githooks/`
(`git config core.hooksPath .githooks`). Eles validam o nome da branch e a mensagem de commit antes
de você chegar ao PR. Veja [Fluxo git](fluxo-git.md).

O dev usa uma pasta de dados separada (`~/.config/ticktask-dev/`), então não mexe no seu app
instalado. Detalhes em [Scripts npm](../comandos/scripts-npm.md).

## Antes de abrir o PR

```bash
npm run typecheck
npm run lint
npm run test
```

Mexeu no runner de workflows (`workflowRunner.ts`), no Feed ou no MCP? Rode também
`npm run test:e2e`. Ele gera o `out/` e sobe o app de verdade, escondido na bandeja, numa pasta
temporária (`HOME` e `TICKTASK_USER_DATA` próprios, MCP numa porta livre), com um Claude Code falso
(`e2e/fake-claude.mjs`). Os cenários rodam pelo MCP:

- run de topo com Pergunta e sub-execução de um membro, as duas sobrevivendo ao app fechado
  (`SIGTERM` e `SIGKILL`);
- `ask_user` de um membro iterativo, com o processo vivo e com o processo morto (retomada por
  `--resume` na mesma sessão);
- `ask_permission` num passo restrito: permitir, negar e "Sempre permitir";
- prazo vencido de Pergunta;
- passo órfão morto na abertura.

Não toca no app instalado nem na pasta de dev. Sem tela, rode com `xvfb-run -a npm run test:e2e`.

A CI roda typecheck, testes, o e2e (sob `xvfb-run`) e `mkdocs build --strict` em todo PR. Se você mexeu numa tela, confira
no app de verdade — testes verdes no jsdom não garantem o comportamento no navegador.

## Convenções de código

- Mude só o que a tarefa pede; prefira código simples a esperto.
- Comentário só para restrição que o código não consegue mostrar (acoplamento com outro arquivo,
  comportamento não óbvio de biblioteca, decisão de segurança).
- Páginas em `*Page.tsx`, hooks em `useX.ts`, stores em `xStore.ts`. Componentes de interface vêm do
  Ant Design, com ícones lucide; cores só de token (`src/renderer/src/theme/`), nunca classe de cor do
  Tailwind nem hex solto.
- Textos da interface em português.
- Antes de inventar cor, raio ou espaçamento, consulte os
  [design tokens](../ui/14-design-tokens.md), que mostram onde cada um mora em `theme/`; as regras estão no [guia de design](../design/guia-de-design.md).
- Antes de mexer numa tela, leia o documento dela no [Mapa da interface](../ui/README.md).
- Lógica nova que dependa de `electron` ou `better-sqlite3`: extraia a parte pura para um módulo
  ao lado e teste esse módulo.
- Não rode `prettier --write` em arquivos legados inteiros; formate só o que você criou.

## Documentação

Este site é feito com [MkDocs Material](https://squidfunk.github.io/mkdocs-material/) a partir da
pasta `docs/` e publicado no GitHub Pages a cada push em `production`. Para ver localmente:

```bash
pip install -r requirements-docs.txt
mkdocs serve
```

Ou, sem instalar nada globalmente, com o [uv](https://docs.astral.sh/uv/):

```bash
uvx --with mkdocs-material mkdocs serve
```

O build da CI usa `--strict`: link quebrado vira erro. Links para arquivos fora de `docs/` devem ser
absolutos (`https://github.com/uesleinasch/pamis/blob/production/<caminho>`).
