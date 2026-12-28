# Pamis

[![CI](https://github.com/uesleinasch/pamis/actions/workflows/ci.yml/badge.svg?branch=production)](https://github.com/uesleinasch/pamis/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/uesleinasch/pamis?label=release&color=705EFF)](https://github.com/uesleinasch/pamis/releases/latest)
[![Docs](https://img.shields.io/badge/docs-MkDocs-705EFF)](https://uesleinasch.github.io/pamis/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

A Pamis (Personal Action & Mind Inbox System, antes CrafyTask e TickTask) é um app desktop para
Linux de tarefas e controle de tempo no estilo GTD (Getting Things Done). É local-first: tudo fica
num banco SQLite na sua máquina, e as integrações são opcionais.

**Documentação completa:** https://uesleinasch.github.io/pamis/

## CrafyTask agora é Pamis

O app e o repositório mudaram de nome (antes `uesleinasch/crafytask`; o GitHub redireciona o
endereço antigo). Para quem já usa:

- **Faça um backup antes de atualizar**: Configurações → Backup → Fazer backup agora.
- **Pacote**: o `.deb` agora se chama `pamis` e substitui o `ticktask` na instalação; o apt remove o
  antigo e instala o novo na mesma operação.
- **Dados**: quem atualiza continua em `~/.config/ticktask`, sem migração; instalação nova usa `~/.config/pamis`.
- **MCP**: o servidor agora se registra como `pamis`. Quem registrou com o nome antigo migra pelo
  botão **Migrar para pamis** em Configurações → Servidor MCP.
- **Integrações**: a agenda do Google e a raiz dos cadernos no Notion são renomeadas no lugar
  (**Pamis** e **Cadernos Pamis**), sem trocar de id.

Detalhes em [Atualizar a partir do CrafyTask ou do TickTask](https://uesleinasch.github.io/pamis/instalacao/#atualizar-a-partir-do-crafytask-ou-do-ticktask).

## Funcionalidades

- **GTD completo**: inbox, próximas ações, aguardando, algum dia, contextos, projetos, áreas,
  metas/horizontes e revisão semanal guiada.
- **Tempo**: timer por tarefa (vários ao mesmo tempo), timer flutuante, time blocks no calendário e
  relatórios.
- **Tarefas ricas**: subtarefas, dependências, recorrência, tags, prazos com hora, notas em editor
  rico (tabelas, imagens, menções `@`) e um desenho Excalidraw por tarefa.
- **Cadernos**: caderno → seção → página, com as mesmas notas e desenhos.
- **Terminal embutido** por tarefa, com pasta de trabalho e comando inicial.
- **Integrações**: Notion, Google Calendar, Jira Cloud e servidor MCP para assistentes como o
  Claude Code.
- **Captura rápida** global (`Ctrl+Shift+Espaço`), bandeja do sistema, início com o sistema e
  backup/restauração.

## Instalação

Baixe o pacote da [última release](https://github.com/uesleinasch/pamis/releases/latest):

```bash
# Debian / Ubuntu
sudo apt install ./pamis-<versão>.deb

# Qualquer distribuição
chmod +x pamis-<versão>.AppImage
./pamis-<versão>.AppImage
```

Quem já usa o CrafyTask ou o TickTask pode instalar por cima: o pacote faz upgrade e os dados continuam na mesma
pasta (`~/.config/ticktask`); instalação nova usa `~/.config/pamis`. Detalhes, inclusive o perfil AppArmor do Ubuntu 24.04+, na
[documentação](https://uesleinasch.github.io/pamis/).

## Desenvolvimento

Requer Node.js 22 e as ferramentas de build do `node-gyp` (Python 3.11, `make`, `g++`).

```bash
git clone https://github.com/uesleinasch/pamis.git
cd pamis
npm install          # também ativa os git hooks de .githooks/
npm run dev          # app com hot reload, numa pasta de dados separada (~/.config/ticktask-dev)
npm run test         # vitest
npm run typecheck
npm run build:linux  # gera .deb e AppImage em dist/
```

Documentação local: `uvx --with mkdocs-material mkdocs serve`.

Arquitetura, convenções e fluxo de trabalho: [CLAUDE.md](CLAUDE.md),
[regras por área](.claude/rules) e [guia de contribuição](.github/CONTRIBUTING.md).

## Fluxo de contribuição (resumo)

- Branches saem de `production` e seguem [Conventional Branch](https://conventionalbranch.org):
  `feature/…`, `bugfix/…`, `hotfix/…`, `chore/…`, `release/vX.Y.Z`.
- Commits e títulos de PR em [Conventional Commits](https://www.conventionalcommits.org/).
- PR para `production` (squash). Releases saem de tags `vX.Y.Z` em `production`; depois,
  `production` é levada para `main` por PR.
- Trailers de coautoria de IA não são aceitos (hooks e CI recusam).

## Licença

[MIT](LICENSE).
