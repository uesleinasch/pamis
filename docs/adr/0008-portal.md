# ADR 0008 — Portal: leitura e código repetitivo no modelo barato

- Status: aceito
- Data: 2026-12-30

## Contexto

O Spotify [publicou](https://engineering.atspotify.com/2026/9/portal-by-spotify-cut-my-claude-code-token-usage-by-90)
um modo de trabalho em que o modelo caro só raciocina: ler arquivo grande e escrever código previsível
vai para um modelo barato. O plugin deles precisa de uma instância do Portal e de um modelo de fora. A
Pamis quer a mesma ideia só com os modelos do Claude Code.

## Provas

Feitas em 2026-12-30 neste repositório, com 66 execuções do `claude -p`, 3 por tarefa e modo. O custo é o
que o Claude Code informa, em preço de API, e soma os dois modelos. As respostas foram corrigidas contra um
gabarito, sem mostrar o modo.

Sessão longa, com quatro pedidos seguidos:

| Modo                | Custo total    | Só o Opus | Nota    | Tempo |
| ------------------- | -------------- | --------- | ------- | ----- |
| Opus sozinho        | US$ 1,86       | US$ 1,86  | 144/147 | 141 s |
| Agentes em Sonnet   | US$ 2,36, +27% | US$ 0,98  | 141/147 | 480 s |
| Agentes em Haiku    | US$ 1,36, −27% | US$ 1,06  | 143/147 | 542 s |

- Nas quatro tarefas soltas testadas com Haiku, o custo caiu de 17% a 31%.
- Um hook que recusa a leitura de arquivo inteiro funcionou numa prova à parte, mas não disparou em 15
  execuções: a instrução bastou.
- Limites: um repositório, 3 repetições, provas em que quase todos tiraram nota alta. Haiku não foi testado
  na busca de erro, nem o hook em sessão longa.

## Decisões

1. **Portal é opção própria do modo de trabalho**, não um valor de `method`: combina com TDD e SDD.
2. **Os dois agentes usam Haiku 5.5.** Com Sonnet o gasto só muda de modelo e aumenta.
3. **Sem hook de bloqueio e sem ferramenta do Spotify.** O método vai na resposta do MCP, como as outras
   opções, e os agentes ficam em `~/.claude/agents`.
4. **Desligado por padrão**, porque troca tempo por custo.
5. **O modelo principal confere** só o que muda a decisão ou vira edição, lendo o trecho; em código gerado,
   roda os testes. Depuração, arquitetura e segurança não são delegadas a eles.

## Consequências

- A sessão aberta antes de ligar a opção não enxerga os agentes. A instrução manda avisar o usuário e
  seguir sem eles.
- Rever depois de duas semanas de uso com `npm run tokens:report`: sem ganho real, a opção sai.
