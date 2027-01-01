import { createHash } from 'node:crypto'
import type { PMDoc, PMNode } from '@shared/markdownToProsemirror'
import { MEMORY_TEXT_MAX } from '@shared/memory'
import { citedFiles } from './mcp/capsule'

export const MEMORY_LIMITS = { text: MEMORY_TEXT_MAX, facts: 100, similar: 5 }

export interface Fact {
  /** Derivado da frase: muda quando ela é editada. */
  id: string
  text: string
  task_id: number | null
  date: string | null
}

const isList = (node: PMNode): boolean =>
  ['bulletList', 'orderedList', 'taskList'].includes(node.type)

// Marca de menção a task dentro do texto corrido: caractere de uso privado, que ninguém digita.
const MARK = '\uE000'
const TASK_MARK = new RegExp(`${MARK}(\\d+)${MARK}([^${MARK}]*)${MARK}`, 'gu')
const SOURCE = new RegExp(
  `\\s*\\((?:${MARK}(\\d+)${MARK}[^${MARK}]*${MARK}|@[^()]+?)?(?:,\\s*)?(\\d{4}-\\d{2}-\\d{2})?\\)`,
  'gu'
)

function flatten(node: PMNode): string {
  if (node.type === 'text') return (node.text ?? '').replaceAll(MARK, '')
  if (node.type === 'hardBreak') return ' '
  if (node.type === 'mention') {
    const label = String(node.attrs?.label ?? '').replaceAll(MARK, '')
    return node.attrs?.entityType === 'task'
      ? `${MARK}${Number(node.attrs.id)}${MARK}${label}${MARK}`
      : `@${label}`
  }
  const inline = ['paragraph', 'heading', 'codeBlock'].includes(node.type)
  return (node.content ?? []).map(flatten).join(inline ? '' : ' ')
}

const flat = (value: string): string => value.replace(/\s+/g, ' ').trim()

// Sem as marcas do Markdown: a mesma frase com e sem elas é o mesmo fato.
export function factId(text: string): string {
  const key = flat(
    text
      .normalize('NFC')
      .toLowerCase()
      .replace(/[`*_~=]/g, '')
  ).replace(/[\s.;!]+$/, '')
  return createHash('sha1').update(key).digest('hex').slice(0, 8)
}

function factOf(item: PMNode): Fact | null {
  const raw = (item.content ?? [])
    .filter((node) => !isList(node))
    .map(flatten)
    .join(' ')
  const source = [...raw.matchAll(SOURCE)].filter(([, task, date]) => task || date).at(-1)
  const body = source
    ? raw.slice(0, source.index) + raw.slice(source.index + source[0].length)
    : raw
  const text = flat(body.replace(TASK_MARK, '@$2'))
  if (!text) return null
  const task = source?.[1] ?? [...body.matchAll(TASK_MARK)][0]?.[1]
  return {
    id: factId(text),
    text,
    task_id: task ? Number(task) : null,
    date: source?.[2] ?? null
  }
}

function itemsOf(nodes: PMNode[]): PMNode[] {
  return nodes
    .filter(isList)
    .flatMap((list) => list.content ?? [])
    .flatMap((item) => [item, ...itemsOf(item.content ?? [])])
}

/** Todo item de lista da página, em qualquer nível; o resto da página não é fato. */
export function readFacts(doc: PMDoc): Fact[] {
  return itemsOf(doc.content)
    .map(factOf)
    .filter((fact) => fact !== null)
}

const STOPWORDS = new Set(
  'a o e as os um uma uns umas de do da dos das em no na nos nas ao aos por pelo pela para pra com sem que se ou mas nao so ja mais como quando onde qual ser sao foi tem ter ha esta este esse essa isso isto ele ela eles elas seu sua sempre nunca deve the of and to in is'.split(
    ' '
  )
)

export function wordsOf(text: string): Set<string> {
  const words = text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => !STOPWORDS.has(word) && (word.length > 1 || /\d/.test(word)))
  return new Set(words.map((word) => (word.length > 3 ? word.replace(/s$/, '') : word)))
}

const common = (a: Set<string>, b: Set<string>): number =>
  [...a].filter((word) => b.has(word)).length

/**
 * Parecido: as palavras em comum são 60% da média dos dois, ou ao menos três e 80% do menor (um
 * fato que cabe dentro do outro).
 */
export function similarFacts<T extends { text: string }>(facts: T[], text: string): T[] {
  const words = wordsOf(text)
  return facts
    .map((fact) => {
      const other = wordsOf(fact.text)
      const shared = common(words, other)
      const dice = (2 * shared) / (words.size + other.size || 1)
      const inside = shared >= 3 && shared / Math.min(words.size, other.size) >= 0.8
      return { fact, dice, similar: dice >= 0.6 || inside }
    })
    .filter(({ similar }) => similar)
    .sort((a, b) => b.dice - a.dice)
    .slice(0, MEMORY_LIMITS.similar)
    .map(({ fact }) => fact)
}

export interface MemoryContext {
  /** A task pai (ou a própria, se solta) e as subtarefas dela. */
  family: number[]
  /** Tasks de fora da família ligadas à task ou à pai por dependência ou menção. */
  neighbors?: number[]
  files: string[]
  /** Nome e objetivo da task. */
  about: string
}

const sameFile = (a: string, b: string): boolean =>
  a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`)

interface Merit {
  disliked?: boolean
  last_useful_at?: string | null
}

/** Entre fatos com a mesma ligação: o que ajudou há menos tempo antes, e o de nota ruim por último. */
export const byMerit = (a: Merit, b: Merit): number =>
  Number(a.disliked ?? false) - Number(b.disliked ?? false) ||
  (b.last_useful_at ?? '').localeCompare(a.last_useful_at ?? '')

/**
 * Ligado, nesta ordem: nasceu na família da task, cita um arquivo dela, nasceu numa task vizinha ou divide duas
 * palavras com nome e objetivo. `neighbor` marca o que só entrou pela vizinhança.
 */
export function linkedFacts<
  T extends Merit & { text: string; task_id: number | null; files?: { path: string }[] }
>(facts: T[], context: MemoryContext): (T & { neighbor?: boolean })[] {
  const about = wordsOf(context.about)
  const files = context.files.map((path) => path.replace(/^\.\//, ''))
  return facts
    .map((fact) => {
      const shared = common(about, wordsOf(fact.text))
      const family = fact.task_id !== null && context.family.includes(fact.task_id)
      const own = (fact.files ?? []).map((file) => file.path)
      const cited = [...own, ...citedFiles([fact.text])].some((path) =>
        files.some((file) => sameFile(path.replace(/^\.\//, ''), file))
      )
      const near = fact.task_id !== null && context.neighbors?.includes(fact.task_id)
      const words = shared >= 2 ? shared : 0
      const reason = family ? 4 : cited ? 3 : near ? 2 : words ? 1 : 0
      const score = (cited ? 500 : 0) + (near ? 250 : 0) + words
      return { fact: reason === 2 && !words ? { ...fact, neighbor: true } : fact, reason, score }
    })
    .filter(({ reason }) => reason > 0)
    .sort((a, b) => b.reason - a.reason || byMerit(a.fact, b.fact) || b.score - a.score)
    .map(({ fact }) => fact)
}
