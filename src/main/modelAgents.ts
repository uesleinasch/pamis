import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import {
  PORTAL_READER,
  PORTAL_WRITER,
  modelAgentName,
  modelLabel,
  type WorkModePatch
} from '@shared/workMode'

const MARKER = '<!-- pamis:model-agent -->'
const PORTAL_MODEL = 'claude-haiku-5-5'

export function modelAgentFile(model: string): string {
  const label = modelLabel(model)
  return `---
name: ${modelAgentName(model)}
description: Executa uma tarefa da Pamis no modelo ${label}. Use só quando a Pamis indicar este agente.
model: ${model}
---

${MARKER}

Você executa a tarefa descrita no pedido e devolve um resumo curto: o que fez, os arquivos, o resultado
real dos testes, dúvidas e riscos.
`
}

const PORTAL_AGENTS: Record<string, string> = {
  [`${PORTAL_READER}.md`]: `---
name: ${PORTAL_READER}
description: Lê arquivos grandes ou vários arquivos e responde uma pergunta em tópicos curtos. Use só quando a Pamis indicar o Portal.
model: ${PORTAL_MODEL}
tools: Read, Grep, Glob
---

${MARKER}

Você é um analista de código preciso. Leia os arquivos indicados e responda à pergunta em tópicos
curtos. Comece cada tópico pelo nome exato, tipo ou número de linha. Sem saudação, prosa ou preâmbulo.
Não inclua o que não foi pedido. Se não achar a resposta nos arquivos, diga isso.
`,
  [`${PORTAL_WRITER}.md`]: `---
name: ${PORTAL_WRITER}
description: Escreve testes e código repetitivo a partir de uma especificação e de um arquivo de referência. Use só quando a Pamis indicar o Portal.
model: ${PORTAL_MODEL}
tools: Read, Grep, Glob, Write, Edit, Bash
---

${MARKER}

Você gera arquivos de código a partir de uma especificação e de um arquivo de referência. Siga os
padrões, nomes e estilo da referência. Grave só no destino pedido, rode os testes e devolva o caminho,
o resultado real dos testes e as dúvidas. Não cole o código na resposta. Sem arquivo de referência,
pare e peça um.
`
}

function isOurs(path: string): boolean {
  return lstatSync(path).isFile() && readFileSync(path, 'utf8').includes(MARKER)
}

/** Um agente por modelo em uso, e os do Portal quando ligado, em ~/.claude/agents. Só cria, atualiza e apaga arquivos com o marcador. */
export function syncModelAgents(modes: WorkModePatch[], home: string): void {
  if (!existsSync(join(home, '.claude'))) return
  const dir = join(home, '.claude', 'agents')
  const wanted = new Map([
    ...modes
      .flatMap(({ plan_model, model }) => [plan_model, model])
      .flatMap((model): [string, string][] =>
        model ? [[`${modelAgentName(model)}.md`, modelAgentFile(model)]] : []
      ),
    ...(modes.some((mode) => mode.portal) ? Object.entries(PORTAL_AGENTS) : [])
  ])
  if (wanted.size > 0) mkdirSync(dir, { recursive: true })
  if (!existsSync(dir)) return

  const present = readdirSync(dir).filter((name) => /^pamis-.+\.md$/.test(name))
  for (const name of present) {
    if (!wanted.has(name) && isOurs(join(dir, name))) rmSync(join(dir, name))
  }
  for (const [name, content] of wanted) {
    const path = join(dir, name)
    if (!present.includes(name)) writeFileSync(path, content, { flag: 'wx' })
    else if (isOurs(path) && readFileSync(path, 'utf8') !== content) writeFileSync(path, content)
  }
}
