export const PARALLEL_GUIDE = `# Como trabalhar em paralelo no mesmo repositório

Vale quando o modo de trabalho da task tem parallel ou subagents ligado, ou quando work_session start devolve same_repo_tasks. O que o usuário pedir na conversa vence este guia.

## O que pode andar junto

- work_session start e get_task devolvem parallel_subtasks. free pode andar ao mesmo tempo; waiting espera as tasks de waits_for ficarem finalizadas.
- free com status executando já tem alguém nela: não abra outra sessão na mesma task.
- Livre quer dizer sem dependência gravada, não sem conflito. Antes de começar duas, compare os arquivos que cada uma deve mudar. Se as duas reescrevem o mesmo trecho, faça uma depois da outra e grave a ordem com task_dependencies.
- Contrato que as duas usam (tipo, esquema de banco, assinatura de função) vem antes, numa task própria já integrada.

## Worktree

Uma task, um worktree, uma branch. Ninguém escreve na pasta principal do repositório.

1. Ache a raiz do repositório principal. git worktree list mostra ela na primeira linha.
2. Atualize a base e crie: git worktree add ".claude/worktrees/<id>-<nome>" -b <branch da task> <base>. A branch segue o padrão de nomes do projeto. A ferramenta de worktree do cliente também serve, se deixar escolher a base.
3. Confira com git check-ignore se a pasta é ignorada. Se não for, acrescente .claude/worktrees/ ao .git/info/exclude, que não vai para o repositório.
4. Grave com update_task: worktree_dir (caminho absoluto) e git_branch. A próxima sessão volta para ele, e work_session start com directory dentro do worktree acha a task.
5. Instale as dependências dentro do worktree com o comando do projeto. Arquivo ignorado pelo git, como .env, não vem junto: peça ao usuário antes de copiar segredo.
6. Porta, banco local e pasta de dados são da máquina, não do worktree. Se dois processos usam os mesmos, troque por variável de ambiente ou rode um por vez.

Se a pasta gravada não existe mais, rode git worktree prune e recrie com git worktree add <pasta> <branch>, sem -b.

## Orquestração com subagentes

- A sessão principal decide, delega e confere. Ficam nela: a Pamis, as perguntas ao usuário, commit, push e merge.
- Respeite max_subagents. Só um subagente escreve por vez em cada worktree; leitura pode ser em paralelo.
- O subagente não vê a conversa. O pedido leva: objetivo, critérios de aceite, pasta absoluta do worktree, arquivos a ler, decisões tomadas, limites, critério de pronto e as regras do projeto que valem ali.
- O retorno é um resumo de até 30 linhas: o que fez, arquivos, resultado real dos testes, dúvidas e riscos.
- Confira pelo git diff e pela saída dos testes, não só pelo resumo.
- Modelo definido: delegue ao agente indicado em instructions ou subtask_models, sem o parâmetro model.

## Integração

Uma task por vez, na ordem das dependências:

1. Commit de tudo no worktree e git status limpo.
2. Atualize a branch com a base nova, pelo jeito do projeto (rebase ou merge).
3. Rode os testes depois de atualizar: duas mudanças certas sozinhas podem quebrar juntas.
4. Integre pelo fluxo do projeto (PR ou merge). Sem regra escrita, pergunte ao usuário.
5. Conclua a task com work_session finish. Só então a próxima se atualiza e integra.

## Conflito

- Leia os dois lados e a task que fez a outra mudança (get_task e task_history) antes de escolher.
- Mantenha a intenção das duas. Não resolva o arquivo todo com --ours ou --theirs.
- Se as intenções se contradizem, pare e pergunte ao usuário, com work_session pause e waiting_for.
- Depois de resolver, rode os testes das duas partes.
- Nunca use git push --force nem git reset --hard numa branch que outra sessão usa.

## Limpeza

- Com a branch integrada e git status limpo: git worktree remove <pasta>, sem --force, e update_task com worktree_dir: null.
- Se o git recusar, há mudança ou arquivo novo ali: mostre ao usuário e deixe como está.
- Worktree de outra task não é seu: não apague nem altere.
`
