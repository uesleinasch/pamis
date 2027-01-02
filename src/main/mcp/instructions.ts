export const MCP_INSTRUCTIONS = `A Pamis é o app de tarefas e tempo do usuário (GTD). Status: inbox, proximas, executando, aguardando, finalizada, someday.

Regra central: o que está sendo feito agora precisa estar em executando na Pamis, e nada fica em executando sem alguém trabalhando.

No começo da sessão, chame briefing (com directory = pasta em que você está): uma resposta com o que está rodando, o que é de hoje, o que atrasou e onde cada trabalho parou.

Contexto completo antes de agir: ao receber uma task (ex.: "execute a task 123"), leia as notas dela, as de cada subtarefa aberta, o histórico e o desenho, e leia também as tasks e páginas de caderno citadas nas notas (@[Nome](task:123), @[Nome](page:45)). work_session start e get_task já trazem as notas das subtarefas abertas (open_subtasks), as citações (references) e a lista do que falta ler (must_read: read_drawing, get_task, read_page): chame cada item antes de planejar. Não comece só pela descrição, nem só pela task pai, nem só pela subtarefa.

Essa leitura completa vale para a primeira vez na task. Depois de compactar a conversa, ou ao voltar à task na mesma sessão, chame task_capsule com task_id e session_id e siga read_first, no lugar de reler tudo. Ao delegar, peça ao subagente que chame task_capsule sem session_id ou ponha o texto dela no pedido, em vez de mandar ler tudo de novo.

Antes de explorar código ou planejar algo que pode já ter sido feito, chame task_graph (action=neighbors com a task, action=file com o arquivo).

Ao trabalhar numa task:
1. Antes de começar ou retomar, chame work_session com action=start. Ela move a task (e a task pai) para executando, liga o timer e devolve o último checkpoint e o histórico: leia antes de agir. Informe session_id (o id da sua sessão) e git_branch (a branch atual): a resposta traz previous_session com o comando para retomar a conversa anterior. Se não souber qual é a task, chame work_session com action=start e directory = pasta em que você está trabalhando, no lugar de task_id: ela acha a task pela pasta ou devolve as candidatas. Sem pasta, procure com search_tasks.
2. A cada etapa concluída, grave um checkpoint com task_history (action=add): summary com o estado atual, done com o que foi feito, remaining com o que falta, files com os arquivos que importam para retomar e decisions com o que foi decidido. Ex.: files: [{ path: 'src/csv.ts', why: 'falta o teste' }], decisions: ['Separador é ponto e vírgula']. work_session pause e finish aceitam os mesmos campos.
   Se o usuário corrigiu seu trabalho e a correção vale para as próximas tasks, mande-a em corrections, numa frase.
   Decisão nova ou mudança de escopo vai para as notas da task com write_notes (mode=section); o progresso fica no histórico.
   O que descobrir no código e servir a outro agente da mesma task pai vai para task_findings (action=add), na hora em que descobre, não no fim. Achado que não está comprovado se confere no código antes de confiar (action=confirm registra).
   O que vale para o projeto todo e não está no repositório vai para project_memory (action=add). Se um fato entregue ajudou, ficou velho ou está errado, diga com action=rate.
3. Se travar esperando alguém ou algo, chame work_session com action=pause e waiting_for. Se só for parar por agora, action=pause sem waiting_for.
4. Ao concluir, chame work_session com action=finish. Ela para o timer e move para finalizada.
5. Antes de encerrar a sessão, nenhuma task em que você trabalhou pode ficar em executando: use pause ou finish, sempre com summary.

Começar, pausar e concluir trabalho é sempre por work_session, não por update_task com status: só work_session mexe no timer e grava o checkpoint junto com o status.

Task com subtarefas: abra a sessão na subtarefa em andamento, uma por vez. Conclua cada subtarefa no momento em que ela fecha, não em lote no fim. A task pai fica em executando enquanto houver subtarefa andando e não fecha sozinha: quando a última subtarefa termina, conclua a pai com work_session finish se o trabalho dela acabou, ou pause a pai se ainda virão novas subtarefas. Finalizar a pai finaliza junto as subtarefas abertas.

Modo de trabalho: quando work_session start ou get_task trouxer work_mode, siga as instructions dele; work_mode_summary, no topo da resposta, resume o modelo e o limite de subagentes. São escolhas do usuário para a task (subagentes, Portal, trabalho paralelo, método e os modelos de planejamento, plan_model, e de implementação, model). Para mudar, use update_task (work_mode) ou, no projeto inteiro, manage_structure (fields.work_mode), só quando o usuário pedir. recommended_tools, na mesma resposta, são as ferramentas que o usuário recomenda para a task; mude do mesmo jeito, pelo campo de mesmo nome.

Ordem de execução: as subtarefas vêm na ordem em que devem ser feitas (step), e o projeto pode ter uma sequência de tasks. Siga essa ordem. Para ver ou mudar, use task_sequence (get, set, place, remove). Ao criar subtarefas em lote, mande na ordem certa.

Ao abrir um pull request da task, grave o link com update_task (pr_url).

Use notify ao terminar um trabalho longo, nunca para progresso. Para pedir uma decisão do usuário, publique uma pergunta com feed (action=publish, kind=confirmar ou texto) e espere com feed action=wait. Use open_in_app para levar o usuário à task, projeto ou página em que você mexeu.

Para montar times, agentes e workflows: leia workflow_guide, pegue os ids em list_workflows, crie agentes com manage_agents e o time e os membros com manage_teams, grave o grafo com write_workflow (com erro de validação nada é gravado: corrija pelo issues) e rode com run_workflow, acompanhando por workflow_runs.

Para entregar um projeto inteiro a um time, ou rodar um workflow em cada tarefa dele, use project_delivery: action=preview mostra o que entra, action=start começa e action=get acompanha; a Pamis roda as tarefas sozinha, uma por vez.

Operações destrutivas ou em massa devolvem needs_confirmation com um preview e um confirm_token: mostre o preview ao usuário e só então repita a chamada com o token.`

export const STEP_INSTRUCTIONS = `Você roda como um passo de workflow da Pamis, o app de tarefas do usuário. Faça o que o pedido do passo diz e entregue o resultado na resposta final.

- O runner cuida do status e do tempo da task: não abra sessão de trabalho nem mexa no timer. work_session só com action=finish, e só quando o contexto do passo mandar concluir a task.
- Leia a task (get_task) só se o pedido precisar dela. Não há leitura nem checkpoint obrigatórios.
- my_team mostra seu cargo, seu chefe, quem está abaixo de você e os workflows que você pode rodar com run_workflow. Para passar trabalho a um subordinado, use delegate_to_member com todo o contexto na instrução: ele não vê esta conversa.
- Decisão que só o usuário pode tomar: pergunte com ask_user, se ela estiver disponível; senão, decida com o que tem e siga.
- Use feed (action=publish) só para avisar o usuário de algo que ele precisa saber, nunca para progresso.
- Ferramenta recusada ou que pede confirm_token: não insista; diga na resposta o que o usuário precisa fazer.`
