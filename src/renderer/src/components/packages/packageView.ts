import type {
  ImportChoice,
  ImportInput,
  ImportPreview,
  ImportPreviewItem,
  ImportResult,
  PackageError,
  PackageItem,
  PackageKind,
  PackageNotice,
  PackageRef
} from '@shared/packageTypes'
import { PACKAGE_KINDS } from '@shared/packageTypes'

interface KindText {
  one: string
  many: string
  title: string
  article: 'o' | 'a'
  self: 'este' | 'esta'
  done: 'importado' | 'importada'
}

const masculine = { article: 'o', self: 'este', done: 'importado' } as const

export const KIND_TEXT: Record<PackageKind, KindText> = {
  team: { one: 'time', many: 'times', title: 'Times', ...masculine },
  workflow: { one: 'workflow', many: 'workflows', title: 'Workflows', ...masculine },
  agent: { one: 'agente', many: 'agentes', title: 'Agentes', ...masculine },
  skill: {
    one: 'skill',
    many: 'skills',
    title: 'Skills',
    article: 'a',
    self: 'esta',
    done: 'importada'
  }
}

export const capitalize = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

const listFormat = new Intl.ListFormat('pt-BR', { type: 'conjunction' })
export const joinNames = (names: string[]): string => listFormat.format(names)

type KindCounts = Record<PackageKind, number>

const countByKind = (items: readonly PackageItem[]): KindCounts => {
  const counts: KindCounts = { team: 0, workflow: 0, agent: 0, skill: 0 }
  for (const item of items) counts[item.kind]++
  return counts
}

const countsText = (counts: KindCounts): string =>
  joinNames(
    PACKAGE_KINDS.filter((kind) => counts[kind] > 0).map(
      (kind) => `${counts[kind]} ${counts[kind] === 1 ? KIND_TEXT[kind].one : KIND_TEXT[kind].many}`
    )
  )

export const packageCounts = (items: readonly PackageItem[]): string =>
  countsText(countByKind(items))

interface PackageItems {
  root: PackageItem
  items: readonly PackageItem[]
}

export const besidesRoot = <T extends PackageItem>(root: PackageItem, items: readonly T[]): T[] =>
  items.filter((i) => i.ref !== root.ref)

const alone = ({ kind }: PackageItem): string => `só ${KIND_TEXT[kind].self} ${KIND_TEXT[kind].one}`

export function exportSummary({ root, items }: PackageItems): string {
  const others = besidesRoot(root, items)
  if (!others.length) return `Vai ${alone(root)}.`
  return `${others.length === 1 ? 'Vai' : 'Vão'} junto ${packageCounts(others)}.`
}

export function importSummary({ root, items }: PackageItems): string {
  const others = besidesRoot(root, items)
  return others.length ? `Traz junto ${packageCounts(others)}.` : `O pacote traz ${alone(root)}.`
}

// ===================== AVISOS =====================

export interface NoticeGroup {
  message: string
  names: string[]
}

const namesOf = (refs: readonly PackageRef[], items: readonly PackageItem[]): string[] =>
  refs.flatMap((ref) => items.find((i) => i.ref === ref)?.name ?? [])

export function groupNotices(
  notices: readonly PackageNotice[],
  items: readonly PackageItem[]
): NoticeGroup[] {
  const groups = Map.groupBy(notices, (n) => n.message)
  return [...groups].map(([message, same]) => ({
    message,
    names:
      items.length > 1
        ? namesOf(
            same.flatMap((n) => n.ref ?? []),
            items
          )
        : []
  }))
}

export function scheduleNotice({ schedules, items }: ImportPreview): NoticeGroup | null {
  if (!schedules.length) return null
  return {
    message:
      schedules.length === 1
        ? 'A agenda entra desligada. Ligue no workflow quando quiser.'
        : 'As agendas entram desligadas. Ligue em cada workflow quando quiser.',
    names: namesOf(schedules, items)
  }
}

// ===================== ESCOLHAS E PERMISSÕES =====================

export type ImportChoices = ImportInput['choices']

export interface ImportDecision {
  choices: ImportChoices
  keep: boolean
}

export const defaultChoices = (items: readonly ImportPreviewItem[]): ImportChoices =>
  Object.fromEntries(
    items.flatMap((i) => (i.match ? [[i.ref, i.match.same ? 'usar' : 'criar']] : []))
  )

export interface PermissionRequests {
  fullAccess: ImportPreviewItem[]
  tools: { item: ImportPreviewItem; rules: string[] }[]
}

/** O que o pacote ainda pede depois das escolhas; null quando não sobra pedido. */
export function permissionRequests(
  { full_access, tools, items }: ImportPreview,
  choices: ImportChoices
): PermissionRequests | null {
  const entering = items.filter((i) => choices[i.ref] !== 'usar')
  const requests = {
    fullAccess: entering.filter((i) => full_access.includes(i.ref)),
    tools: entering.flatMap((item) => {
      const asked = tools.find((t) => t.ref === item.ref)
      return asked ? [{ item, rules: asked.rules }] : []
    })
  }
  return requests.fullAccess.length || requests.tools.length ? requests : null
}

export function permissionTitle({ fullAccess, tools }: PermissionRequests): string {
  const asks = [
    ...(fullAccess.length ? ['acesso total'] : []),
    ...(tools.length ? ['ferramentas liberadas'] : [])
  ]
  return `Este pacote pede ${joinNames(asks)}`
}

export function chooseItem(
  preview: ImportPreview,
  decision: ImportDecision,
  ref: PackageRef,
  choice: ImportChoice
): ImportDecision {
  const choices = { ...decision.choices, [ref]: choice }
  return { choices, keep: decision.keep && permissionRequests(preview, choices) !== null }
}

export const importInput = (
  preview: ImportPreview,
  { choices, keep }: ImportDecision
): ImportInput => ({
  token: preview.token,
  choices,
  keep_permissions: keep && permissionRequests(preview, choices) !== null
})

// ===================== RESULTADO =====================

export function successText(root: PackageItem, { created, reused }: ImportResult): string {
  const text = KIND_TEXT[root.kind]
  if (created[root.kind] === 0) {
    const rest = countsText(created)
    return `Você já tinha ${text.article} ${text.one} ${root.name}. ${rest ? `O resto entrou: ${rest}.` : 'Nada mudou.'}`
  }
  const rest = countsText({ ...created, [root.kind]: created[root.kind] - 1 })
  const again =
    reused === 1 ? ' 1 item seu foi reaproveitado.' : ` ${reused} itens seus foram reaproveitados.`
  return `${capitalize(text.one)} ${root.name} ${text.done}${rest ? `, com ${rest}` : ''}.${reused ? again : ''}`
}

export type PackageStage = 'preview' | 'save' | 'open' | 'import'

const EXPORT_TITLES = {
  claude_missing: 'Falta um arquivo do Claude Code',
  too_large: 'O pacote ficou grande demais',
  invalid: 'Este pacote não poderia ser importado'
}
const FAILURE_TITLES: Record<PackageStage, Partial<Record<PackageError, string>>> = {
  preview: { ...EXPORT_TITLES, io: 'Não deu para juntar os itens do arquivo' },
  save: { ...EXPORT_TITLES, io: 'Não deu para salvar o arquivo' },
  open: {
    invalid: 'Este arquivo não pode ser importado',
    newer_version: 'Este pacote é de uma Pamis mais nova',
    too_large: 'O arquivo passa de 10 MB',
    io: 'Não deu para ler o arquivo'
  },
  import: {
    expired: 'A prévia venceu',
    not_found: 'Um item que você escolheu usar não existe mais',
    io: 'A importação falhou'
  }
}

export interface FailureView {
  title: string
  keepsPreview: boolean
  retry: boolean
}

export function failureView(
  stage: PackageStage,
  reason: PackageError,
  kind?: PackageKind
): FailureView {
  const keepsPreview = reason === 'io' && (stage === 'save' || stage === 'import')
  const exporting = stage === 'preview' || stage === 'save'
  const gone = exporting && reason === 'not_found' && kind
  return {
    title: gone
      ? `${capitalize(KIND_TEXT[kind].self)} ${KIND_TEXT[kind].one} não existe mais`
      : (FAILURE_TITLES[stage][reason] ?? 'Algo deu errado com o pacote'),
    keepsPreview,
    retry: exporting && !keepsPreview && reason !== 'not_found'
  }
}
