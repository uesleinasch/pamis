import type { HistoryFile } from '@shared/types'

export const FINDING_LIMITS = {
  text: 240,
  files: 5,
  symbols: 5,
  symbol: 80,
  snippet: 300,
  agent: 60,
  proof: 500
}

export type FindingCheckKind = 'proved' | 'checked' | 'contradicted'
export type FindingStatus =
  | 'comprovado'
  | 'conferido'
  | 'não conferido'
  | 'conferir de novo'
  | 'contestado'

export interface FindingCheck {
  kind: FindingCheckKind
  agent: string
  session_id: string | null
  proof: string | null
  files: HistoryFile[]
  created_at: string
}

export interface Finding {
  id: number
  task_id: number
  source_task_id: number | null
  agent: string
  session_id: string | null
  text: string
  files: HistoryFile[]
  symbols: string[]
  snippet: string | null
  created_at: string
  /** Em ordem de gravação. */
  checks: FindingCheck[]
}

export type RankedFinding = Finding & { status: FindingStatus; score: number }

const flat = (value: string): string => value.normalize('NFC').replace(/\s+/g, ' ').trim()

export function sameAgent(a: string, b: string): boolean {
  return flat(a).toLowerCase() === flat(b).toLowerCase()
}

/** Dois achados são o mesmo quando a frase normalizada e o conjunto de arquivos batem. */
export function findingKey(text: string, files: HistoryFile[]): string {
  const phrase = flat(text)
    .toLowerCase()
    .replace(/[\s.;!]+$/, '')
  return JSON.stringify([phrase, ...files.map((file) => file.path).sort()])
}

/**
 * Pesos: comprovado +10, cada outro agente que conferiu +1, arquivo mudado -1 no total. Só conta a
 * confirmação feita sobre a versão atual dos arquivos; prova posterior derruba a contestação.
 */
export function judgeFinding(
  finding: Finding,
  isCurrent: (files: HistoryFile[]) => boolean
): { status: FindingStatus; score: number } {
  const kinds = finding.checks.map((check) => check.kind)
  if (kinds.lastIndexOf('contradicted') > kinds.lastIndexOf('proved')) {
    return { status: 'contestado', score: -1 }
  }
  const confirmations = finding.checks.filter(
    ({ kind, agent }) =>
      kind === 'proved' || (kind === 'checked' && !sameAgent(agent, finding.agent))
  )
  const valid = confirmations.filter((check) => isCurrent(check.files))
  if (valid.length === 0 && !isCurrent((confirmations.at(-1) ?? finding).files)) {
    return { status: 'conferir de novo', score: -1 }
  }
  const proved = valid.some((check) => check.kind === 'proved')
  const checkers = new Set(
    valid
      .filter((check) => check.kind === 'checked')
      .map((check) => flat(check.agent).toLowerCase())
  ).size
  return {
    status: proved ? 'comprovado' : checkers > 0 ? 'conferido' : 'não conferido',
    score: (proved ? 10 : 0) + checkers
  }
}

export function rankFindings(
  findings: Finding[],
  isCurrent: (files: HistoryFile[]) => boolean
): RankedFinding[] {
  return findings
    .map((finding) => ({ ...finding, ...judgeFinding(finding, isCurrent) }))
    .filter((finding) => finding.status !== 'contestado')
    .sort((a, b) => b.score - a.score || b.id - a.id)
}

function findingLine({ id, status, text, files }: RankedFinding): string {
  const others = files.length > 1 ? ` +${files.length - 1}` : ''
  return `- #${id} [${status}] ${text} (${files[0]?.path ?? ''}${others})`
}

/** Só linhas inteiras, da mais confiável para a menos, em até `max` caracteres. */
export function findingIndex(
  findings: RankedFinding[],
  max: number,
  more: string,
  lineOf = findingLine
): string {
  return indexLines(findings.map(lineOf), max, more)
}

export function indexLines(lines: string[], max: number, more: string): string {
  const all = lines.join('\n')
  if (all.length <= max) return all
  const rest = (count: number): string => `- e mais ${count}: ${more}`
  let room = max - rest(lines.length).length
  if (room < 0) return ''
  const cut = lines.findIndex((line) => (room -= line.length + 1) < 0)
  return [...lines.slice(0, cut), rest(lines.length - cut)].join('\n')
}

/** Os achados cuja linha entrou inteira no texto. */
export function shownIn(
  findings: RankedFinding[],
  text: string,
  lineOf = findingLine
): RankedFinding[] {
  const lines = new Set(text.split('\n'))
  return findings.filter((finding) => lines.has(lineOf(finding)))
}

/** O bloco do subagente: índice, como abrir e como gravar; vazio se nem a parte fixa couber. */
export function findingBlock(
  findings: RankedFinding[],
  options: { taskId: number; agent?: string; command: string; max: number }
): string {
  const { taskId, agent, command, max } = options
  const tool = (action: string): string => `task_findings action=${action} task_id=${taskId}`
  const record = `Descobriu algo que outro agente vai usar? Grave na hora: ${tool('add')} agent="${agent ?? '<nome só seu>'}" text="<uma frase>" files=["<arquivo>"].`
  const shell = `Sem MCP: ${command} finding --task ${taskId} --agent "${agent ?? '<nome só seu>'}" --file "<arquivo>" "<uma frase>"`
  const head = '## Achados de outros agentes nesta task\n'
  const foot = `Detalhe: ${tool('get')} id=<id>. Confira no código o que não está comprovado e registre com action=confirm.`
  const fixed = findings.length > 0 ? [head, '\n', foot, '\n', record].join('') : record
  if (fixed.length > max) return record.length <= max ? record : ''
  const index = findingIndex(findings, max - fixed.length, tool('list'))
  const block = index ? `${head}${index}\n${foot}\n${record}` : record
  return block.length + 1 + shell.length <= max ? `${block}\n${shell}` : block
}
