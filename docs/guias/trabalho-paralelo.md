# Vários agentes no mesmo projeto

Duas sessões do Claude Code na mesma pasta brigam pelos mesmos arquivos e pela mesma branch. O
**modo de trabalho** resolve isso: você diz na Pamis como a tarefa deve ser feita, e cada tarefa
passa a usar a própria cópia do repositório, chamada *worktree*.

Você precisa de uma pasta com git e do [Claude Code ligado à Pamis](../integracoes/mcp.md).

## 1. Ligar o modo de trabalho

Abra o projeto e clique em **Modo de trabalho**. O que você escolher ali vale para todas as tarefas
dele.

| Opção | O que faz |
| --- | --- |
| Usar subagentes | o agente principal pode dividir o trabalho com ajudantes |
| Máximo ao mesmo tempo | quantos ajudantes podem rodar juntos (padrão 3, até 10) |
| Trabalho paralelo | cada tarefa usa a própria cópia do repositório |
| Método | Automático, TDD (teste primeiro) ou SDD (especificação primeiro) |
| Modelo de planejamento | quem escreve o plano, com a versão exata, como Fable 5.2 |
| Modelo de implementação | quem faz cada subtarefa, como Opus 5.6 |

A tarefa tem o mesmo botão. Cada opção é herdada sozinha, da tarefa pai e depois do projeto, e a tela
diz de onde veio. Trocar na tarefa vale só para ela; `↶` volta a herdar.

## 2. Separar o trabalho em subtarefas

Crie uma subtarefa para cada parte e ligue as dependências entre elas na aba **Relações**. Com o
trabalho paralelo ligado, cada subtarefa aberta mostra:

- **Livre**: pode começar agora, junto com as outras livres.
- **Espera a …**: depende de outra que ainda não terminou.

Livre quer dizer sem dependência gravada. Se duas partes mexem no mesmo arquivo, ligue uma à outra e
faça em sequência. Cada subtarefa também pode ter o próprio modelo, nessa mesma aba.

## 3. Trabalhar pelo terminal

Abra uma sessão do Claude Code para cada subtarefa livre e peça: "execute a task 123". O agente lê o
modo de trabalho, cria a cópia em `.claude/worktrees/<id>-<nome>`, trabalha nela e grava a pasta e a
branch na tarefa (aba **Detalhes**, em **Ambiente**). A sessão seguinte volta para a mesma cópia.

Numa sessão do terminal, o modo de trabalho é orientação: a Pamis não força o modelo nem o número de
ajudantes.

Se outra tarefa já está em andamento na mesma pasta, a tela avisa e oferece **Trabalhar em paralelo**.
O aviso não bloqueia nada.

## 4. Trabalhar por workflows e times

Quando a tarefa roda por um [workflow](workflows-e-times.md), a própria Pamis aplica o modo:

- cria a cópia antes do primeiro passo, ou volta à que já existe;
- limita os ajudantes ao máximo escolhido;
- usa o modelo da tarefa quando o nó e o agente não têm um próprio.

Duas tarefas podem rodar ao mesmo tempo no mesmo repositório, cada uma na sua cópia.

## 5. Juntar tudo

Integre uma tarefa por vez, na ordem das dependências: atualize a branch, rode os testes, integre e
só então passe para a próxima. O agente segue esse roteiro pelo guia que a Pamis entrega a ele.

A Pamis nunca apaga uma cópia. Depois de integrar, o agente remove a dele; se houver mudança sem
salvar no git, ela fica onde está.

## Bom saber

- Arquivos fora do git, como `.env` e `node_modules`, não vão para a cópia nova.
- A aba **Git** e o terminal da tarefa abrem a pasta principal, não a cópia.
- Pasta sem git roda como antes, sem cópia.
- Modelo novo precisa da versão: `opus` é recusado, **Opus 5.6** é aceito. O que já estava gravado sem
  versão continua rodando, com um aviso no campo.
