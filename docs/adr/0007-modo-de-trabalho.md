# ADR 0007 — Modo de trabalho e trabalho paralelo

- Status: aceito
- Data: 2026-12-28

## Contexto

Várias sessões e agentes trabalham no mesmo repositório ao mesmo tempo. Hoje a Pamis não diz como
dividir esse trabalho: o usuário cola nas notas da task a instrução de orquestração, o modelo e o
método. O épico #1487 leva isso para opções do projeto e da task, entregues ao agente pelo MCP.

O desenho dependia de comportamentos do Claude Code que foram provados antes de construir.

## Provas

Feitas em 2026-12-28 com o Claude Code 2.1.358, num repositório descartável, com a sessão em Haiku 5.5.

| Pergunta                                                          | Resultado                                                              |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------- |
| Subagente com versão exata por `--agents` (passo com `-p`)        | Funciona: o consumo mostrou `claude-opus-5-5`                          |
| Subagente com versão exata por arquivo em `.claude/agents`        | Funciona se o arquivo existe antes da sessão                           |
| Arquivo de agente criado com a sessão `-p` aberta                 | Não funciona: "Agent type not found"                                   |
| `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS=1` com três chamadas juntas | Funciona: uma aceita e duas recusadas, com aviso para tentar depois    |
| `--worktree` com `-p`                                             | Funciona. Cria `.claude/worktrees/<nome>` e a branch `worktree-<nome>` |
| `--resume` de dentro do worktree                                  | Funciona e continua nele                                               |
| `--resume` com `--fork-session` da pasta principal                | Roda na pasta principal, não no worktree                               |
| Limpeza do worktree depois do `-p`                                | Não acontece: fica travado, e o git recusa remover com arquivo novo    |
| Skill servida pelo MCP em sessão interativa                       | Não carregou: o cliente leu a extensão e não pediu `skills/list`       |

O parâmetro `model` da ferramenta `Agent` só aceita apelido, segundo a
[documentação](https://code.claude.com/docs/en/sub-agents). A versão exata depende da definição do agente.

Sobre a skill, a [documentação](https://code.claude.com/docs/en/mcp) diz que ela não vale em `claude -p`,
que exige a revisão 2026-07-28 do protocolo e que, em conta Team ou Enterprise, fica desligada por padrão
até 2027-01-21. A conta usada na prova é Team, o que explica o resultado. A Pamis usa o SDK 1.30, sem
essa revisão. Não foi provado se a skill carrega com a opção ligada.

## Decisões

1. **O modo vai na resposta de `work_session` e `get_task`.** Vale em qualquer cliente e nos passos de
   workflow, sem instalar nada.
2. **Herança:** subtarefa, tarefa pai, projeto, padrão da Pamis.
3. **O modelo é gravado como id completo** (`claude-opus-5-6`). Apelido novo é recusado.
4. **Versão exata nos workflows:** a definição do agente leva o id completo no `--agents` do passo.
5. **Versão exata nas sessões do usuário:** ao escolher um modelo na tela, a Pamis grava um agente por
   versão em uso em `~/.claude/agents` (ex.: `pamis-opus-5-6.md`). Ela só altera e apaga arquivos que ela
   criou. Vale na próxima sessão.
6. **Limite de subagentes:** variável de ambiente nos passos de workflow; instrução nas sessões do usuário.
7. **Worktree:** na sessão do usuário o agente cria, com a orientação da Pamis. Nos workflows a Pamis cria
   com o git, sem usar `--worktree`: assim ela escolhe a base e não herda a trava do Claude Code. O passo
   roda com a pasta do worktree como `cwd`, também na retomada.
8. **Worktree com mudança nunca é apagado sozinho.**
9. **Tarefa que depende de outra não roda em paralelo.**
10. **O guia completo é uma ferramenta de leitura do MCP**, como `workflow_guide`. A skill servida pelo
    MCP fica fora da v4.7.0.

## Atualização de 2027-01-02: modelo de planejamento

O modo de trabalho guarda dois modelos (#1639): `plan_model`, o de planejamento, e `model`, que continua
sendo o de implementação. Nada gravado muda de sentido. Cada um herda sozinho e tem o próprio agente em
`~/.claude/agents`. Com os dois diferentes, o agente recebe uma instrução por fase; sem `plan_model`, a
resposta é a de antes. Workflows e times usam só `model`: o nó não tem fase.

## Consequências

- Escolher um modelo passa a escrever fora da pasta de dados da Pamis, em `~/.claude/agents`.
- Uma sessão já aberta não enxerga um modelo escolhido depois. A resposta do MCP precisa dizer isso.
- Numa sessão do usuário, o limite e o worktree dependem de o agente seguir a instrução.
- Worktrees de workflow acumulam até o usuário integrar ou descartar o trabalho.

Rever a decisão 10 quando a Pamis adotar a revisão 2026-07-28 do protocolo, e a 5 se a ferramenta
`Agent` passar a aceitar o id completo.
