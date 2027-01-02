# ADR 0006 — Pacotes: exportar e importar times, workflows, agentes e skills

- Status: aceito
- Data: 2026-12-17

## Contexto

Times, workflows, agentes e skills só existiam no banco de quem os montou. O usuário quer mandar um
deles para outra Pamis, e também publicar na internet para qualquer pessoa usar.

O que pesa na escolha:

- Um item depende de outros. Um time usa agentes, que usam skills, e dispara workflows. Sem eles, o
  item chega quebrado.
- Os ids do banco, as pastas e as regras de "Sempre permitir" só valem na máquina de origem.
- Parte dos agentes e skills vem do Claude Code: a Pamis guarda o nome, e o texto fica num arquivo
  que quem importa não tem.
- O arquivo vem da internet. O conteúdo dele vira instrução de um agente que altera arquivos e roda
  comandos na máquina de quem importa.
- Formato publicado é difícil de mudar: os arquivos continuam por aí.

## Opções

**Formato do arquivo**

| Opção | Veredito |
| --- | --- |
| A. JSON único (`.pamis.json`) | Escolhida: só há texto, dá para ler e comparar no GitHub, e valida-se inteiro antes de usar |
| B. Zip com um arquivo por item | Só compensa com anexos, que não existem; traz caminho de arquivo e descompactação para proteger |

**Agente e skill do Claude Code** (decisão do usuário, 17/12/2026)

| Opção | Veredito |
| --- | --- |
| A. Copiar o texto para o pacote | Escolhida: quem importa não precisa instalar nada |
| B. Levar só o nome | Quem importa teria de instalar o mesmo plugin antes, e sem ele o passo falha |

**Quantos itens por pacote**

| Opção | Veredito |
| --- | --- |
| A. Um item raiz, com tudo o que ele usa | Escolhida: a prévia tem um assunto só, e o fim abre esse item |
| B. Vários itens raiz | Pede uma tela de seleção ao exportar. Fica fora desta entrega |

## Decisão

Um pacote é **um arquivo JSON versionado, com um item raiz e tudo o que ele usa**. Nada é gravado
antes de uma prévia, e nada entra com permissão sem a pessoa marcar.

### Formato

```json
{
  "format": "pamis-package",
  "version": 1,
  "app_version": "4.5.0",
  "exported_at": "2026-12-17T18:00:00.000Z",
  "root": "agent-1",
  "teams": [],
  "workflows": [],
  "agents": [
    {
      "ref": "agent-1",
      "team": null,
      "name": "Revisor",
      "description": "Revisa o diff antes do PR",
      "instructions": "Leia o diff e aponte os erros.",
      "model": null,
      "allowed_tools": ["Read", "Grep"],
      "skills": ["skill-1"]
    }
  ],
  "skills": [
    {
      "ref": "skill-1",
      "team": null,
      "name": "revisao",
      "description": "Roteiro da revisão",
      "body": "Comece pelos testes."
    }
  ]
}
```

- Os tipos estão em `src/shared/packageTypes.ts`. Todo campo é obrigatório, fora os do nó do
  workflow que também são opcionais no app.
- Um item cita outro pela referência interna (`team-1`, `member-1`, `workflow-1`, `agent-1`,
  `skill-1`), nunca pelo id do banco.
- As listas seguem a ordem dos ids do banco de origem, e a importação **grava na ordem do arquivo**.
  É o que faz exportar, importar e exportar de novo dar o mesmo conteúdo, fora a data, a versão do
  app e a agenda, que volta desligada. O teste de ida e volta depende disso.

### O que cada tipo leva

| Raiz | Vai junto |
| --- | --- |
| Skill | só ela |
| Agente | as skills vinculadas |
| Workflow | agentes e skills dos nós; com nó Membro, também o time dele, só com o organograma (agentes principais, de apoio e skills) |
| Time | organograma, agentes principais e de apoio, skills, entrada, os workflows do time, os da entrada e os que os membros disparam |

- O time trazido por um workflow vai sem a entrada e sem os outros workflows. O disparo de um
  workflow que ficou fora sai do membro e vira aviso na prévia.
- Workflow de time **sem** nó Membro, exportado sozinho, sai Global, com o modelo e a permissão que
  herdava do time.
- Agente ou skill de um time, usado fora dele no pacote, sai Global. Senão a importação recusaria a
  referência.
- Nó que aponta para item apagado vai sem a ligação, com aviso.

### O que nunca sai

Ids do banco, pasta de trabalho, projeto, execuções, custos, datas dos itens, última vez da agenda e as regras
de "Sempre permitir" (as que têm `origin`: trazem comandos e caminhos da máquina). A regra de
ferramenta **escrita à mão** sai, no workflow e no agente, e a prévia de exportação
mostra as que têm comando ou caminho.

### Claude Code como cópia

O item sai com o texto do arquivo, sem o frontmatter, e entra como item da Pamis. Se o arquivo não
está mais na máquina, a exportação é recusada e diz qual é.

O que se perde:

- O **limite de ferramentas** do agente. Na Pamis, `allowed_tools` libera ferramenta, não restringe.
  O `tools` do arquivo vira ferramenta liberada, e o `disallowedTools` some.
- Os **outros arquivos da skill** (scripts, referências): a skill da Pamis só guarda texto.
- Os outros campos do frontmatter e a ligação com o original: atualizar o plugin não muda a cópia.

A prévia de exportação avisa nos dois primeiros casos e quando o texto vem de um plugin, para
conferir a licença.

### Todo pacote exportado pode ser importado

`packageBytes` monta o arquivo e o passa pela mesma leitura da importação (`parsePackage` e o teto de
10 MB), já na prévia. Texto acima do limite, como o de um arquivo do Claude Code com mais de 100 mil
caracteres, recusa a exportação e diz de qual item é. O que é gravado são os bytes conferidos.

### Entrada hostil

`packageFile.ts` lê e valida antes de qualquer uso:

- No máximo 10 MB. Só arquivo comum: pasta, FIFO e arquivo especial são recusados.
- UTF-8 e JSON válidos, e depois os schemas zod dos próprios canais de criação
  (`workflowSchemas.ts`), com os mesmos limites de tamanho.
- **Campo desconhecido recusa o arquivo.** Os schemas descartam o que não conhecem, então
  `droppedField` compara o que entrou com o que sobrou.
- Toda referência existe, é do tipo certo e vale para o time de quem a usa; o organograma e os
  agentes de apoio passam por `checkOrg` e `checkSupportAgents`.
- O renderer nunca manda caminho: o main abre o diálogo e guarda o pacote lido sob um `token`, só em
  memória. Abrir outro pacote vence o anterior.
- Pelo MCP (`workflow_packages`) não há diálogo, então o caminho vem do cliente: completo, com `.pamis.json`, fora de
  pasta protegida e sem trocar arquivo existente. Importar sempre pede `confirm_token`, preso ao conteúdo lido.
- A gravação é uma transação só. Falhou no meio, nada fica.

### Permissões e agenda

- A prévia diz quem pede acesso total e quais ferramentas. Uma caixa, **Manter estas permissões**,
  vem desmarcada. Desmarcada, acesso total vira restrita e nenhuma ferramenta é liberada.
- A agenda entra sempre desligada, com a caixa marcada ou não.

### Nomes repetidos

- Só agente e skill são comparados, com os itens Globais da Pamis de mesmo nome. Igual começa em
  "Usar o que já existe"; diferente, em "Criar outro".
- "Usar" vale para o item exato que a prévia mostrou. Se ele sumiu ou mudou de nome, nada é gravado.
- "Criar outro" põe um sufixo: `revisor-2` em agente e skill. Time e workflow sempre criam, e o
  repetido vira `Squad (2)`.
- Item existente nunca muda. Skill que só servia a um agente reaproveitado não entra.

### Comando embutido em skill

O Claude Code roda o comando embutido no texto de uma skill (exclamação e crase) ao carregá-la, sem
passar pelo `PreToolUse`
([documentação](https://code.claude.com/docs/en/skills#permission-checks-on-injected-commands)). O
guarda de comando destrutivo da Pamis não o via. Agora o mesmo guarda fica também no hook
`PreSkillShellCommand` (`commandGuardSettings` em `claudeArgs.ts`), e ali o `ask` bloqueia sem
perguntar. A prévia de importação avisa quando uma skill tem comando assim.

## Como evoluir o formato

- **Campo novo em time, workflow, agente ou skill muda o formato.** Ele precisa entrar em
  `packageTypes.ts`, `packageExport.ts`, `packageImport.ts` e no schema de `packageFile.ts`.
- Depois da primeira release com pacotes, qualquer campo novo pede `version` maior. A Pamis antiga
  recusa campo que não conhece como arquivo inválido. Com a versão maior, ela diz "Este pacote é de
  uma Pamis mais nova".
- **Versão 2 (2027-01-02):** tudo o que a v4.10.0 não conhece. `packageVersion` (`packageFile.ts`) confere
  o conteúdo com `VERSION_1`, o retrato dos campos que a v4.10.0 lê: se algum sobra, o arquivo sai na 2;
  senão, na 1, que a Pamis antiga abre. Campo novo não entra nesse retrato. O leitor aceita as duas.
- Campo novo **no valor padrão fica fora do arquivo**, para o pacote sem novidade seguir na 1. Quem importa
  sem o campo recebe o mesmo padrão.
- Campos da 2:
  - Workflow: `shared_with`; `lean_steps`, `helper_agents`, `step_toolset` e `short_output`, só quando
    desligados; `member_session_mode`, só quando não é `nova`.
  - Nó: o tipo `comando`, `command`, `timeout_minutes`, `output_var`, `condition.field`, e `max_turns`,
    `effort` e `output` quando preenchidos.
  - Time: `max_step_turns`, só quando preenchido; sem ele, o time entra sem limite de turnos.
- `shared_with` traz os outros times que usam o workflow (ADR 0010).
  Com um workflow na raiz, vão também os times ligados; com um time, os workflows ligados a ele e o
  organograma do dono. Vínculo com time que ficou fora do pacote vira aviso.

## Consequências

- Um pacote publicado funciona em outra Pamis sem instalar mais nada além do Claude Code.
- Instruções, prompts e skills saem como estão escritos. A Pamis pede revisão, mas não procura senha
  nem nome de cliente.
- Importar de novo a versão nova de um pacote cria outro time ou workflow. Não há atualização por
  cima.
- **Limite que resta:** num passo com acesso total, o comando embutido que não é destrutivo ainda
  roda sozinho quando a skill carrega. No Claude Code anterior ao 2.1.332 o hook não existe, e nem o
  destrutivo é barrado. Em passo restrito, o Claude Code não carrega a skill se o comando não está liberado.
- Os limites do pacote entram como estão. A prévia avisa, com os valores, quando o gasto ou a
  delegação é diferente do padrão da Pamis; o tempo por passo entra sem aviso.
- Exportar e importar só existem na tela. O servidor MCP não tem ferramenta para isso.

Rever esta decisão se pedirem vários itens num pacote, atualização por cima ou anexos. Para fechar o
limite do comando embutido, o Claude Code tem a chave `disableSkillShellExecution`, que a Pamis não
usa: ela desliga também os comandos das skills do próprio usuário.
