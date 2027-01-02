# Workflows e times

**Workflows** encadeiam passos do Claude Code num grafo: cada passo roda um agente, uma instrução
solta ou um membro de time, e o resultado de um passo alimenta o próximo. **Times** são
organogramas de agentes com cargo, que recebem tarefas da Pamis e delegam entre si. Para montar
o primeiro, siga [Workflows e times: primeiros passos](workflows-primeiros-passos.md).

Tudo roda na sua máquina, com o Claude Code instalado e o seu login: a Pamis não tem servidor
nem chave de API própria.

## Onde fica

| Tela | O que tem |
| --- | --- |
| **Workflows** (`/workflows`) | abas Workflows e Execuções; estado do Claude Code |
| **Agentes e Skills** (`/catalog`) | abas Agentes e Skills, com o filtro de time |
| Editor (`/workflows/<id>`) | canvas com paleta, propriedades, Problemas e Opções |
| Execução (`/workflows/runs/<id>`) | o grafo com o estado de cada nó, passos, logs e custo |
| **Times** (`/teams`) | lista de times; cada time com Organograma, Tarefas, Entrada, Fila e Configuração |
| Tarefa | selo do time, blocos **Time** e **Workflow**, botão **Rodar workflow** |
| Lista de tarefas | selo do time, filtro **Time**, **Enviar ao time…** no lote |

A barra de status mostra as execuções ativas, e a paleta (++ctrl+k++) leva às execuções e aos
times.

## Nós

| Nó | Faz |
| --- | --- |
| **Início** | ponto de entrada; mostra o gatilho que vale |
| **Agente** | roda um agente com o prompt; skills extras só neste passo |
| **Instrução** | roda o Claude Code sem agente, com uma instrução solta |
| **Membro** | chama um cargo do time (o agente dele, com cargo e responsabilidade); só em workflow de time |
| **Condição** | escolhe a saída Sim ou Não: por regra pronta (deu certo, falhou, contém o texto, expressão regular) ou por IA |
| **Pergunta** | para a execução e manda uma pergunta ao Feed: Confirmar ou negar (segue por Sim ou por Não) ou Texto (a resposta vira a saída); prazo opcional |
| **Fim** | encerra a execução como ok ou falhou |

Uma ligação que volta a um nó anterior passando por uma Condição vira **laço**, com limite de 1 a
10 voltas. No limite, a execução pausa e pergunta o que fazer.

Os passos de Agente, Instrução e Membro já vêm com dois comandos para o agente usar, que gastam
menos contexto que a saída inteira:

- `pamis-check <comando>`: roda a checagem (typecheck, testes, lint, build) e devolve só o código de
  saída, a duração e as linhas de erro.
- `pamis-diff [base]`: lista os arquivos mudados na branch, com linhas somadas e tiradas por pasta.

Comando destrutivo dentro do `pamis-check` pede a sua permissão do mesmo jeito.

Em **Opções → Execução** dá para desligar, por workflow, o que a Pamis põe em todo passo. Tudo vem
ligado:

- **Agentes de apoio da Pamis**: a coleta e o resumo passam para agentes em Haiku.
- **Ferramentas prontas**: os dois comandos acima. O passo de Comando continua com eles mesmo com a
  opção desligada.
- **Saída curta**: o passo responde com um resumo e deixa o material longo num arquivo da execução.

## Variáveis no prompt

| Variável | Valor |
| --- | --- |
| `{{entrada}}` | o texto dado ao rodar (no time, em cadeia, a saída do workflow anterior) |
| `{{anterior}}` | a saída do passo anterior |
| `{{no.<id>.saida}}` | a saída de um nó específico |
| `{{task.nome}}`, `{{task.notas}}` | a tarefa da execução (gatilho "Pela task" ou entrega ao time) |
| `{{time.nome}}`, `{{membro.cargo}}` | o time e o cargo do membro |

## Gatilhos

- **Manual**: botão Rodar (central, editor, tarefa) ou o MCP.
- **Pela task**: o workflow aparece no campo Workflow da tarefa e no Rodar a partir dela.
- **Agenda**: Diário, Dias da semana ou Intervalo em horas. Só com o app aberto (na bandeja vale);
  hora perdida roda uma vez ao abrir; com execução ativa ou erro no grafo, a vez é pulada.
- **Tarefa recebida**: o workflow está na entrada de um time.

## Execução

- O app roda no máximo **2 execuções ao mesmo tempo**, uma por time e uma por workflow fora de time;
  as outras esperam na fila.
- **Pasta**: a da tarefa (ou do projeto dela), depois a do workflow, a do projeto do workflow, a do
  time e por fim a pasta pessoal. O modal Rodar mostra a que vale, e "Copiar comando" abre o
  `claude --resume` nessa pasta. Com o [trabalho paralelo](trabalho-paralelo.md) ligado na tarefa, a
  execução roda na cópia dela.
- **Modelo**: vale o do nó, depois o do agente, o da tarefa, o do workflow e o do time. Escolha sempre
  a versão, como Opus 5.6; `opus` é recusado.
- **Permissões**: Restrita (padrão: só as ferramentas liberadas) ou Acesso total, que pede
  confirmação a cada execução. Na Restrita, quando o passo precisa de uma ferramenta fora da lista,
  ele pergunta no **Feed** e espera: Permitir libera só aquela vez, Negar faz o passo seguir sem
  ela, e "Sempre permitir … neste workflow" grava a regra no workflow, e nenhum passo dele volta a
  perguntar por ela, nem na execução em curso. As regras ficam em Opções do workflow →
  Permissões → **Ferramentas permitidas**, com a execução que as liberou e o link para o pedido no
  Feed; ali dá para remover uma regra ou adicionar outra à mão (ex.: `Bash(npm run lint:*)`). Se o app fechar com o pedido aberto, o passo retoma pela
  sessão do Claude Code quando você responder.
- **Limites**: tempo limite e teto de gasto por passo (Opções do workflow) e, no time, teto de
  gasto por execução. O teto é aproximado: o Claude Code confere depois do turno. O **Limite de turnos
  por passo** é opcional: o membro que chega nele para e o passo falha. Na execução, **Retomar passo**
  continua a mesma conversa com mais turnos.
- Execuções e logs ficam **7 dias** depois de terminar e então são apagados. Os logs não entram no
  backup.
- **Aguardando você**: na Pergunta (ou quando um passo pergunta pelo Feed), a execução fica em
  "Aguardando você", sem processo aberto. Responda no Feed, na tela da execução ou por um cliente
  MCP. O tempo esperando não conta no limite do passo; a fila do time espera junto, mas a vaga das 2
  execuções fica livre. Com prazo, sem resposta a pergunta expira: Confirmar segue por Não, Texto
  termina como falhou. Cancelar a execução expira as perguntas dela.
- Fechar o app com execução rodando ou pausada: ao abrir, ela aparece como **falhou**. A que está
  aguardando você continua aguardando, e segue quando você responder.

## Times

- **Organograma**: cada membro tem cargo, responsabilidade, agente e um chefe. Membro sem chefe é
  **líder**; "Desligar do chefe" faz dele líder do próprio ramo.
- **Delegação**: um membro com **Pode delegar** passa trabalho a um **subordinado direto**, um por
  vez. Os limites do time valem para a execução inteira: profundidade (padrão 3), delegações (10) e
  teto de gasto (US$ 5).
- **Modo iterativo**: desligado por padrão, o membro trabalha sozinho até o fim. Ligado no painel
  do membro, ele pode parar e perguntar a você quando faltar uma decisão que só você pode tomar
  (pela tool `ask_user`): a pergunta chega no Feed, Confirmar ou texto, e o passo espera a resposta
  sem contar no limite de tempo. O cartão do membro mostra "Modo iterativo: pergunta a você".
- **Entrada**: os workflows que rodam quando o time recebe uma tarefa, em ordem, **em cadeia** (a
  saída de um vira `{{entrada}}` do próximo; uma falha cancela o resto da cadeia) ou **isolados**.
- **Fila**: uma tarefa por vez por time. A tarefa vai para Executando quando a vez dela chega, para
  Aguardando se algo pausa ou falha e para Próximas quando o recebimento termina bem. Tarefa
  bloqueada por dependência não pode ser entregue.
- **Agentes do Claude Code**: o membro pode usar um agente instalado no Claude Code. Agente da pasta
  `.claude` de um projeto só existe quando o passo roda na pasta desse projeto; fora dela o passo
  falha com o motivo.

## Entregar um projeto

Em vez de entregar tarefa por tarefa, passe o projeto inteiro a um time ou a um workflow. A Pamis
roda as tarefas uma por vez, na ordem da sequência do projeto.

- **Onde**: botão **Entregar projeto** no cabeçalho do projeto, no cartão **Entrega** ou no `⋯` da
  lista de projetos. Só projeto **Ativo** e sem outra entrega aberta.
- **Destino**: um time (cada tarefa passa pelo recebimento dele) ou um workflow com o gatilho "Pela
  task". O modal mostra antes o que entra, o que espera e o que fica de fora.
- **Entram**: tarefas em Inbox ou Próximas, sem bloqueio. Épico entra como uma tarefa só.
- **Esperam**: tarefas bloqueadas, em Aguardando ou em Executando. A entrega fica em Aguardando e
  segue sozinha quando uma delas é liberada.
- **Ficam de fora**: Someday, recorrentes, subtarefas e tarefas de outro time.
- **Planejar antes**: sem tarefa que possa entrar, a Pamis cria a tarefa "Planejar o projeto", que
  monta as tarefas; depois a entrega segue com elas.
- **Teto de gasto**: opcional, conferido antes de cada tarefa. Ao bater nele a entrega pausa, e você
  continua com um teto novo. O limite é de 50 tarefas por entrega.
- **Falha ou cancelamento**: a entrega pausa e avisa no Feed. No cartão Entrega você escolhe
  **Tentar de novo**, **Pular** ou **Encerrar**.
- **Projeto que deixa de ser Ativo**: a tarefa da vez termina, a próxima não começa e a entrega pausa
  com aviso no Feed. Volte o projeto para Ativo e clique em **Continuar**.
- **Acesso total**: a execução nasce com o **Auto mode** ligado e não pergunta o que fica dentro da
  pasta dela. Pasta nova pede a sua confirmação antes. Comando destrutivo ou edição fora da pasta,
  `git push` forçado, pasta protegida e pergunta de texto continuam parando. Dá para desligar o Auto
  mode na tela da execução.
- **Acompanhar**: o cartão Entrega mostra a tarefa da vez, o gasto e o resultado de cada tarefa. A
  fila do time e a tela da execução mostram de qual projeto a tarefa veio.
- **Fim**: sem tarefa para entrar nem para esperar, a entrega fica Concluída e avisa no Feed. O
  status do projeto não muda sozinho.

## Exportar e importar

Um time, workflow, agente ou skill vira um arquivo `.pamis.json`, com tudo o que ele usa. Quem
recebe o arquivo importa na Pamis dele. Cada arquivo leva um item e o que vem junto.

### Exportar

1. Abra o `⋯` do item, na lista ou na tela dele, e escolha **Exportar…**.
2. Confira a prévia: o que vai junto e os avisos.
3. Clique em **Salvar arquivo…** e escolha a pasta.

| Ao exportar | Vai junto |
| --- | --- |
| **Skill** | só ela |
| **Agente** | as skills vinculadas |
| **Workflow** | os agentes e as skills dos nós; com nó Membro, também o time, só com o organograma |
| **Time** | organograma, agentes, skills, entrada, os workflows do time e os que os membros disparam |

Não vão: pasta de trabalho, projeto, execuções e o que você liberou em "Sempre permitir".

Agente e skill do Claude Code vão como **cópia do texto**. Quem importa recebe um item da Pamis, sem
o limite de ferramentas do agente original e sem os outros arquivos da skill. Se o item ainda não
está em uso na Pamis, ponha-o num time ou workflow antes de exportar.

!!! warning "Antes de publicar"

    Os textos vão como estão escritos. A Pamis não procura segredo por você. Leia instruções, prompts
    e skills, e tire:

    - senhas, tokens e chaves;
    - nomes de clientes e de pessoas;
    - caminhos do seu computador. A prévia mostra as ferramentas com comando ou caminho; mude no
      agente ou em Opções do workflow → Permissões.

    Se a prévia disser que o texto é de um plugin, confira se a licença dele deixa publicar.

### Importar

1. Clique em **Importar** em Times, Workflows ou Agentes e Skills. Os três aceitam qualquer pacote.
2. Escolha o arquivo e leia a prévia. Até aqui nada foi gravado.
3. Decida sobre as permissões e os nomes repetidos, e clique em **Importar**. A Pamis abre o item.

- **Permissões**: se o pacote pede acesso total ou ferramentas liberadas, a prévia mostra quem pede.
  Com **Manter estas permissões** desmarcada, tudo entra restrito e você libera depois. Marcada, o
  botão vira **Importar com permissões**.
- **Nomes que você já tem**: em agente ou skill repetido, escolha **Usar o que já existe** ou **Criar
  outro**, que entra com um número no nome (`revisor-2`). O que é seu não muda. Time e workflow
  sempre entram como novos.
- **Agenda**: entra desligada. Ligue no workflow quando quiser.
- **Pasta**: não vem no pacote. Escolha a do time ou do workflow antes de rodar.

!!! danger "Antes de importar da internet"

    Um pacote diz a um agente o que fazer no seu computador. Importar não roda nada; rodar, sim.

    - Só marque **Manter estas permissões** se você confia em quem fez.
    - Leia as instruções, os prompts e as skills antes da primeira execução.
    - Leia primeiro a skill com o aviso "Tem comando no texto que roda sozinho quando um agente usa a
      skill". Num passo com acesso total, esse comando roda sem perguntar. A Pamis só barra os
      destrutivos, como `rm -r`, e para isso o Claude Code precisa ser o 2.1.332 ou mais novo.
    - Confira os limites de tempo, de gasto e de delegação: eles vêm como estão no pacote. A prévia
      avisa quando o gasto ou a delegação é diferente do padrão da Pamis.

### Quando o arquivo não entra

| Mensagem | O que fazer |
| --- | --- |
| Este arquivo não pode ser importado | Baixe de novo, ou peça outro a quem publicou. Arquivo editado à mão também cai aqui |
| Este pacote é de uma Pamis mais nova | Atualize a Pamis |
| O arquivo passa de 10 MB | Confira se é o arquivo certo |
| A prévia venceu | Escolha o arquivo de novo |

Em todos os casos, nada é gravado.

Ao exportar, "O pacote ficou grande demais" tem dois casos: um texto com mais de 100 mil caracteres
(a mensagem diz de qual item) ou o arquivo inteiro com mais de 10 MB (exporte um item menor).

## Excluir

- Workflow com execução ativa não é excluído; ao excluir, o histórico de execuções sai junto e as
  tarefas que usavam o workflow ficam sem workflow.
- Time com tarefas, workflows ou execução ativa não é excluído.
- Membro usado em nó Membro não é apagado; os subordinados de quem sai passam ao chefe dele.
- Agente ou skill em uso não é apagado.

## Pelo MCP

Um assistente conectado ao [servidor MCP](../integracoes/mcp.md) monta e roda tudo isso:
`list_workflows`, `workflow_guide`, `write_workflow`, `manage_agents`, `manage_teams`,
`run_workflow`, `workflow_runs` e `project_delivery` (entrega de projeto). Lista em [Ferramentas MCP](../comandos/ferramentas-mcp.md#workflows-e-times).
Exportar e importar pacotes só pela tela.

## Dados e privacidade

Workflows, times e execuções ficam só no banco local. Não vão ao Notion, ao Jira nem ao Google.
Ao rodar, o texto do passo vai à Anthropic pelo Claude Code, com o seu login.

O pacote exportado é um arquivo comum, sem cifra, salvo na pasta que você escolher: quem o tiver lê
todo o texto. A Pamis não envia nem publica o arquivo.

Cada passo fala com o app por um token MCP próprio, que vale só enquanto o passo roda.
