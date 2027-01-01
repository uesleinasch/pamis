# Grafo — rota `/graph`

As relações entre projetos, tarefas, fatos, páginas de caderno e arquivos. Só leitura. Regras de
desenho no guia §8 "Grafo"; protótipo `#grafo`.

A página é `pages/GraphPage.tsx`, com as peças em `components/graph/`. Os dados vêm de
`hooks/useGraph.ts` (`graph:load`), relidos em `tasks:refresh`: filtros, nó escolhido, zoom e a posição
dos nós que não mudaram ficam como estavam. O main monta nós e ligações em `graphView.ts` (testado), sobre
`taskGraphQueries.ts` e `memoryFactQueries.ts`, sem tabela própria. No renderer, `graphModel.ts` (filtros,
limite, alcance e caminho) e `graphLayout.ts` (posição) são puros e testados.

## Entrada

- Sidebar, grupo **Conhecimento**, item **Grafo** (`ChartNetwork`); "Ir para Grafo" na paleta (`Ctrl+K`).
- **Ver no grafo** no detalhe de um fato: `/graph?node=f<id>&project=<id>` abre em Tarefas, no projeto do
  fato e com ele escolhido.
- **Voltar à tela** com o app aberto traz nível, filtros, Grafo ou Lista e o nó escolhido. Fica só em memória
  (`remembered` em `GraphPage.tsx`); projeto ou nó que não existe mais é ignorado. **Ver no grafo** vence o que
  estava guardado, e o pedido sai do endereço depois de atendido.
- Carregando: `Spin`. Falha na primeira leitura: aviso com **Tentar de novo**.

## Barra (`GraphToolbar.tsx`)

- **Nível:** Projetos (padrão) ou Tarefas.
- **Projetos:** um ou vários; vazio são todos. Trocar limpa o nó escolhido. Arquivados não aparecem.
- **Achar no grafo:** todo nó que passa pelos filtros, mesmo o que ficou fora pelo limite; escolher leva
  até ele, no zoom de leitura, e desfaz **Ver só o que está perto**.
- **Mostrar** (só em Tarefas), com o número de filtros mudados: tipos de nó, tipos de ligação e **Só
  tarefas abertas**, que começa ligado.
- **Grafo/Lista:** abaixo de `lg`, só o ícone.

## Nível Projetos

- Um nó por projeto ativo (ou pelos escolhidos), com o número de tarefas abertas. A linha entre dois traz
  quantas ligações há entre tarefas, fatos, páginas e arquivos deles, contando as finalizadas.
- Painel: tarefas abertas, fatos, **Ver as tarefas**, **Projetos ligados** e **Ver os dois juntos**. Duplo
  clique no nó também abre as tarefas.

## Nível Tarefas

- **Nós:** tarefa (ícone e cor do status), fato (`Brain`), página (`NotebookText`) e arquivo (`File`), numa
  moldura por projeto. Página, arquivo ou tarefa sem um projeto só, fato de todos e fato de projeto apagado
  ficam em **Fora de um projeto**. Tarefa arquivada não aparece.
- **Arquivo** aparece enquanto uma tarefa ou um fato do filtro mexe nele ou o cita. O mesmo caminho em
  projetos diferentes são dois arquivos.
- **Ligações:**

| Ligação | De → para | Traço |
| --- | --- | --- |
| Tarefa pai | subtarefa → pai | contínuo |
| Dependência | tarefa → a que ela espera | contínuo, grosso, com seta |
| Citação | nota da tarefa ou página → o que ela cita com `@` | tracejado, com seta |
| Mesma branch ou PR | entre tarefas | traço e ponto |
| Arquivo | tarefa → arquivo de checkpoint ou achado | tracejado curto |
| Fato | fato → tarefa de origem e arquivos citados | pontilhado, na cor primária |

- Estar no mesmo projeto, no mesmo marco ou ter a mesma tarefa pai não vira linha. Duas ligações entre os
  mesmos nós saem lado a lado.
- Mais de 12 tarefas na mesma branch ou PR ligam-se todas a uma só, a primeira aberta; o
  painel diz quantas são e que ela não é a principal.
- **Limite:** 150 nós de cada tipo (`KIND_LIMIT`): tarefas, fatos e páginas mexidos por último e os arquivos com mais
  ligações. Um aviso diz quantos havia. O nó pedido por outra tela ou achado na busca, com os vizinhos, passa na frente.

## Canvas (`GraphCanvas.tsx`)

- `@xyflow/react`, com o fundo e os controles do canvas de workflow. As linhas e as molduras são SVG e HTML
  próprios no mesmo plano.
- Arrastar o fundo ou um nó, roda do mouse, setas, `+`, `-`, `Shift+1` (ajustar à tela) e `Esc` (solta o nó).
  Nó arrastado volta ao lugar quando os filtros mudam ou entra e sai um nó ou uma ligação.
- Longe (zoom abaixo de 55%), os nomes dos nós somem e o da moldura cresce.
- **Legenda** com os tipos de ligação visíveis; some abaixo de `md` e no nível Projetos.
- Cada nó é um botão com tipo, nome, status e número de ligações no nome acessível; `Tab` leva a vista
  até ele.

## Nó escolhido (`GraphPanel.tsx`)

Painel de 340px ao lado a partir de `xl`; abaixo, `Drawer` à direita (400px) ou, abaixo de `md`, embaixo
(70% da altura). O resto do grafo esmaece. Abaixo de `xl` e no nível Projetos, o painel espera 300 ms
para o duplo clique não cair nele. Escolher pelo teclado leva o foco ao painel ou ao conteúdo do `Drawer`, e
fechar devolve o foco ao nó ou à linha; o clique do mouse não move o foco.

- Tipo, id, status, nome e projeto (na página, caderno e seção).
- **Abrir tarefa**, **Abrir fato** (`/memory?fact=<id>`) ou **Abrir página** (`/notebooks?page=<id>`).
- **Ver só o que está perto:** 1, 2 ou 3 passos a partir do nó escolhido; **Mostrar tudo** desfaz.
- **Relações** por tipo e sentido (Subtarefa de, Subtarefas, Espera por, Libera, Cita, Citada por…);
  clicar escolhe o outro nó.
- **Finalizadas escondidas:** com "Só tarefas abertas" ligado, quantas tarefas finalizadas ligadas ao nó não
  aparecem, com **Mostrar finalizadas**, que desliga o filtro, mantém o nó escolhido e
  leva o foco ao painel.
- **Caminho até:** o caminho mais curto até outro nó da tela, com a ligação de cada passo.

## Lista (`GraphList.tsx`)

As mesmas ligações em tabela (De, Ligação, Para; uma coluna só abaixo de `md`), e os nós
**Sem ligação**, as duas partes de 100 em 100. É o caminho completo por teclado e leitor de tela: cada nome é um botão que abre o painel.

## Vazios

- "Este projeto ainda não tem tarefas nem fatos." ou "Nada aparece com esses filtros.": **Limpar filtros**.
- "Aqui só há tarefas finalizadas.": **Mostrar finalizadas**.
- Sem nenhum dado na Pamis, "Ainda não há tarefas nem fatos.", sem botão.
- "Nenhum projeto ativo.": **Ver as tarefas**.
