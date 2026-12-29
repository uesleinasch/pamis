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
import { modelAgentName, modelLabel } from '@shared/workMode'

const MARKER = '<!-- pamis:model-agent -->'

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

function isOurs(path: string): boolean {
  return lstatSync(path).isFile() && readFileSync(path, 'utf8').includes(MARKER)
}

/** Um agente por modelo em uso em ~/.claude/agents. Só cria, atualiza e apaga arquivos com o marcador. */
export function syncModelAgents(models: string[], home: string): void {
  if (!existsSync(join(home, '.claude'))) return
  const dir = join(home, '.claude', 'agents')
  const wanted = new Map(models.map((model) => [`${modelAgentName(model)}.md`, model]))
  if (wanted.size > 0) mkdirSync(dir, { recursive: true })
  if (!existsSync(dir)) return

  const present = readdirSync(dir).filter((name) => /^pamis-.+\.md$/.test(name))
  for (const name of present) {
    if (!wanted.has(name) && isOurs(join(dir, name))) rmSync(join(dir, name))
  }
  for (const [name, model] of wanted) {
    const path = join(dir, name)
    const content = modelAgentFile(model)
    if (!present.includes(name)) writeFileSync(path, content, { flag: 'wx' })
    else if (isOurs(path) && readFileSync(path, 'utf8') !== content) writeFileSync(path, content)
  }
}
