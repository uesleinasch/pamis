import { createHash } from 'node:crypto'
import type { PMDoc, PMNode } from '@shared/markdownToProsemirror'
import { citedFiles } from './mcp/capsule'

export const MEMORY_LIMITS = { text: 240, facts: 100, similar: 5 }

export const MEMORY_INTRO =
  'O que vale para o projeto todo e não está no repositório. Cada item de lista é um fato: corrija, apague ou acrescente à vontade.'

export interface Fact {
  /** Derivado da frase: muda quando ela é editada. */
  id: string
  text: string
  task_id: number | null
  date: string | null
}

const LISTS: Record<string, string> = {
  bulletList: 'listItem',
  orderedList: 'listItem',
  taskList: 'taskItem'
}
const isList = (node: PMNode): boolean => node.type in LISTS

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

// Sem as marcas do Markdown: reescrever a página por write_page não pode trocar o id dos fatos.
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

export function factNode(
  text: string,
  task: { id: number; name: string } | null,
  date: string
): PMNode {
  if (!task) return { type: 'paragraph', content: [{ type: 'text', text: `${text} (${date})` }] }
  return {
    type: 'paragraph',
    content: [
      { type: 'text', text: `${text} (` },
      { type: 'mention', attrs: { id: task.id, label: task.name, entityType: 'task' } },
      { type: 'text', text: `, ${date})` }
    ]
  }
}

export function appendFact(doc: PMDoc, fact: PMNode): PMDoc {
  const item: PMNode = { type: 'listItem', content: [fact] }
  const at = doc.content.findLastIndex((node) => node.type === 'bulletList')
  if (at < 0) {
    return { ...doc, content: [...doc.content, { type: 'bulletList', content: [item] }] }
  }
  const list = doc.content[at]
  return {
    ...doc,
    content: doc.content.with(at, { ...list, content: [...(list.content ?? []), item] })
  }
}

/** Troca o fato no lugar dele, ou o tira sem `next`; a lista aninhada no item fica. */
export function changeFact(doc: PMDoc, id: string, next?: PMNode): PMDoc {
  let pending = next
  const edit = (nodes: PMNode[]): PMNode[] =>
    nodes.flatMap((node) => {
      if (!isList(node) || !node.content) return [node]
      const content = node.content.flatMap((item) => {
        const found = factOf(item)?.id === id
        const replacement = found ? pending : undefined
        if (found) pending = undefined
        const inner = edit(item.content ?? [])
        if (!found) return [item.content ? { ...item, content: inner } : item]
        const nested = inner.filter(isList)
        if (replacement) return [{ ...item, content: [replacement, ...nested] }]
        return nested
          .flatMap((list) => list.content ?? [])
          .map((child) => sameKind(child, LISTS[node.type]))
      })
      return content.length > 0 ? [{ ...node, content }] : []
    })
  return { ...doc, content: edit(doc.content) }
}

function sameKind(item: PMNode, type: string): PMNode {
  if (item.type === type) return item
  return {
    type,
    ...(type === 'taskItem' && { attrs: { checked: false } }),
    content: item.content
  }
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

export type AddPlan =
  | { kind: 'add' | 'replace' | 'missing' | 'full' }
  | { kind: 'same'; fact: Fact }
  /** A frase nova já existe em outro item: o substituído sai e nada é repetido. */
  | { kind: 'merge'; fact: Fact }
  | { kind: 'similar'; facts: Fact[] }

export function planAdd(
  facts: Fact[],
  text: string,
  { replaces, distinct }: { replaces?: string; distinct?: boolean } = {}
): AddPlan {
  if (replaces && !facts.some((fact) => fact.id === replaces)) return { kind: 'missing' }
  const same = facts.find((fact) => fact.id === factId(text))
  if (same) return { kind: replaces && replaces !== same.id ? 'merge' : 'same', fact: same }
  if (replaces) return { kind: 'replace' }
  const similar = distinct ? [] : similarFacts(facts, text)
  if (similar.length > 0) return { kind: 'similar', facts: similar }
  return { kind: facts.length >= MEMORY_LIMITS.facts ? 'full' : 'add' }
}

/** Sem query, todos, do mais recente para o mais antigo na página; com ela, por palavras em comum. */
export function searchFacts(facts: Fact[], query?: string): Fact[] {
  const newest = facts.toReversed()
  if (!query?.trim()) return newest
  const words = wordsOf(query)
  return newest
    .map((fact) => ({ fact, hits: common(words, wordsOf(fact.text)) }))
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .map(({ fact }) => fact)
}

export interface MemoryContext {
  /** A task pai (ou a própria, se solta) e as subtarefas dela. */
  family: number[]
  files: string[]
  /** Nome e objetivo da task. */
  about: string
}

const sameFile = (a: string, b: string): boolean =>
  a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`)

/** Ligado: nasceu na família da task, cita um arquivo dela ou divide duas palavras com nome e objetivo. */
export function linkedFacts(facts: Fact[], context: MemoryContext): Fact[] {
  const about = wordsOf(context.about)
  const files = context.files.map((path) => path.replace(/^\.\//, ''))
  return facts
    .toReversed()
    .map((fact) => {
      const shared = common(about, wordsOf(fact.text))
      const family = fact.task_id !== null && context.family.includes(fact.task_id)
      const cited = citedFiles([fact.text]).some((path) =>
        files.some((file) => sameFile(path.replace(/^\.\//, ''), file))
      )
      return { fact, score: (family ? 1000 : 0) + (cited ? 500 : 0) + (shared >= 2 ? shared : 0) }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ fact }) => fact)
}
