# Memória — rota `/memory`

Os fatos curtos que os agentes precisam saber e o código não mostra, e a fila de sugestões para
revisar. Regras de desenho no guia §8 "Memória"; protótipo `#memoria`.

A página é `pages/MemoryPage.tsx`, com as peças em `components/memory/`. Os dados vêm de
`hooks/useMemory.ts`: `useMemory` (`memory:list` e `memory:suggestions`) e `useMemoryPending`
(`memory:countSuggestions`, o contador do menu), relidos em `tasks:refresh`. Filtro, grupos, situação
e o que o formulário envia ficam em `memoryView.ts` (puro, testado). As regras de gravação ficam no main
(`memoryActions.ts`, `memoryRules.ts`).

## Entrada

- Sidebar, grupo **Conhecimento**, item **Memória** (`Brain`), com o número de sugestões para
  revisar; "Ir para Memória" na paleta (`Ctrl+K`).
- `/memory?fact=<id>` abre já no detalhe do fato (é o **Abrir fato** do Grafo).
- Duas abas com contador: **Fatos** (`Brain`) e **Para revisar** (`ListChecks`).
- Carregando: `Spin`. Falha na primeira leitura: aviso com **Tentar de novo**.

## Aba Fatos (`MemoryFacts.tsx`, `MemoryList.tsx`)

- **Filtros:** busca (texto, sinônimos, pasta e arquivos, sem acento e caixa), Projeto, Tipo e Situação
  (A conferir, Sem prova, Nunca úteis: entregues e nunca marcados como úteis). "Só os que valem para
  todos" não inclui fato de projeto apagado.
- **Cards/Tabela** (`pamis:memoryView`, padrão Tabela; abaixo de `md`, só cards) e **Novo fato**.
- **Aviso** com o número de fatos para conferir (arquivo que mudou ou sumiu, ou fato esquecido); **Conferir** filtra por eles.
- **Dois grupos** com contagem: Fixados e Outros fatos.
- **Tabela:** Fato (até duas linhas, com as marcas), Tipo e Vale para; Origem a partir de `xl` e Uso a
  partir de `lg`. **Card:** as mesmas informações, sem a origem.
- Clicar na linha ou no card abre o detalhe; pelo teclado, o texto do fato é um botão.
- `⋯`: Editar, Fixar ou Desafixar e Apagar… (pede confirmação).
- **Marcas:** A conferir (`FileClock`, âmbar) e Sem prova (`CircleDashed`, neutro).
- **Vale para:** projeto e pasta, "Todos os projetos" (`Globe`) ou "Projeto apagado" (`FolderX`): o
  fato fica guardado, mas não vale para ninguém até você escolher outro lugar.
- **Esquecido:** sem fixar e há 90 dias sem sinal de vida (gravação ou importação, texto novo, **Ainda vale**,
  **Confirmar** ou nota útil de um agente). Entrega, fixar e desafixar não contam. A regra é `isIdle`, em
  `shared/memory.ts`, a mesma da entrega aos agentes. Nada é apagado.
- **Vazio:** o que é a memória e **Novo fato**. Sem resultado: **Limpar filtros**.

## Detalhe (`MemoryDetail.tsx`)

`Drawer` à direita, 460px (tela cheia abaixo de `sm`).

- Tipo, marcas, texto e "Também chamado de".
- **Este fato ainda vale?** (arquivo mudou ou sumiu, ou fato esquecido; o texto diz o motivo, com o do arquivo
  primeiro): **Ainda vale** renova o fato, passa a contar da versão de agora, tira o arquivo que sumiu e confirma o fato sem prova; **Corrigir** abre o formulário.
- **O agente gravou sem prova:** **Confirmar** passa a origem para Você. Não aparece junto com "Este fato ainda vale?".
- **Onde vale:** projeto, pasta e arquivos, com "igual", "mudou" ou "não existe mais". Arquivo gravado sem
  versão, ou de projeto sem pasta no disco, aparece só com o caminho: não dá para saber se mudou.
- **De onde veio:** origem, tarefa (some se ela não existe mais) e data.
- **Uso:** entregas, em quantas foi útil e a última.
- **Antes deste:** textos anteriores, com a data e o motivo da troca.
- **Editar**, **Fixar** ou **Desafixar**, **Ver no grafo** (abre o [Grafo](22-grafo.md) já neste fato) e
  **Apagar**.

## Formulário (`MemoryForm.tsx`)

No mesmo `Drawer`: Novo fato, Editar fato ou Editar sugestão.

- **Fato** (até 240 caracteres), **Por que mudou** (só ao reescrever um fato), **Também chamado de**
  (tags), **Tipo**, **Vale para**, **Pasta** e **Arquivos** (só com projeto) e **Fixar no topo**.
- **Vale para** lista os projetos ativos e o projeto atual do fato, mesmo se ele não estiver ativo. Num
  fato novo vem com o projeto do filtro; sem filtro, começa vazio e é obrigatório escolher.
- **Senha ou token** no texto, nos sinônimos ou no motivo: o erro aparece no campo e nada é gravado. A
  regra é a mesma do main (`hasSecret` em `shared/memory.ts`).
- Ao editar, só vai para o banco o que mudou no formulário. Mudar o texto passa a origem para Você.
- Os botões travam durante a gravação. Se ela falhar, a mensagem diz o motivo e o formulário fica como
  estava; a lista recarregar também não mexe no rascunho.

## Fato parecido

Aparece no formulário, ao guardar, e na sugestão que já tem um parecido.
Se o antigo vale para todos os projetos, a caixa diz isso.

- **Trocar o antigo:** o texto novo toma o lugar do antigo, que vai para "Antes deste". Se o antigo vale
  para todos os projetos, o novo também passa a valer para todos, sem pasta nem arquivos, mesmo que
  tenha sido escrito para um projeto.
- **Guardar os dois:** grava os dois fatos.
- Fato igual a um que já existe não é gravado de novo; a mensagem avisa.

## Aba Para revisar (`MemoryReview.tsx`)

Uma sugestão por linha, sem card: de onde veio, tarefa de origem, em quantos dias expira (em destaque
com 7 ou menos), texto, tipo e onde vale.

- **De onde veio:** Achado comprovado (`BadgeCheck`), Decisão de um checkpoint (`Signpost`) ou Correção sua
  (`UserRound`), a que o agente contou no checkpoint.
- **Quando chega:** ao concluir uma tarefa de um projeto, até 3 por tarefa; primeiro as correções, depois
  os achados e as decisões. A regra fica em `memorySuggestions.ts` (puro, testado).
- **Aceitar**, **Editar** (abre o formulário) e **Recusar**. O achado aceito fica com a origem Agente, com
  prova; a decisão, a correção e o texto editado ficam com a origem Você.
- O que foi aceito ou recusado não é sugerido de novo.
- **Vazio:** "Nada para revisar. Novas sugestões chegam quando uma tarefa é concluída."
