import { describe, expect, it } from 'vitest'
import type {
  ImportPreview,
  ImportPreviewItem,
  ImportResult,
  PackageItem,
  PackageKind
} from '@shared/packageTypes'
import {
  chooseItem,
  defaultChoices,
  exportSummary,
  failureView,
  groupNotices,
  importInput,
  importSummary,
  permissionRequests,
  permissionTitle,
  scheduleNotice,
  successText
} from './packageView'

const item = (
  kind: PackageKind,
  n: number,
  name: string,
  match: ImportPreviewItem['match'] = null
): ImportPreviewItem => ({ ref: `${kind}-${n}`, kind, name, description: '', match })

const team = item('team', 1, 'Squad')
const flow = item('workflow', 1, 'Entregar')
const sameAgent = item('agent', 1, 'Dev', { id: 7, same: true })
const otherAgent = item('agent', 2, 'QA', { id: 8, same: false })
const skill = item('skill', 1, 'tdd')

const preview = (over: Partial<ImportPreview> = {}): ImportPreview => ({
  token: 't',
  root: team,
  items: [team, flow, sameAgent, otherAgent, skill],
  full_access: [],
  tools: [],
  schedules: [],
  notices: [],
  ...over
})

const only = (root: PackageItem): { root: PackageItem; items: PackageItem[] } => ({
  root,
  items: [root]
})

describe('contagem', () => {
  it('diz o que vai junto, no plural e no singular', () => {
    expect(exportSummary(preview())).toBe('Vão junto 1 workflow, 2 agentes e 1 skill.')
    expect(exportSummary({ root: sameAgent, items: [sameAgent, skill] })).toBe('Vai junto 1 skill.')
  })

  it('diz quando o item vai sozinho', () => {
    expect(exportSummary(only(skill))).toBe('Vai só esta skill.')
    expect(exportSummary(only(sameAgent))).toBe('Vai só este agente.')
  })

  it('diz o que o pacote traz', () => {
    expect(importSummary(preview())).toBe('Traz junto 1 workflow, 2 agentes e 1 skill.')
    expect(importSummary(only(skill))).toBe('O pacote traz só esta skill.')
    expect(importSummary(only(flow))).toBe('O pacote traz só este workflow.')
  })
})

describe('avisos', () => {
  it('junta os avisos iguais numa linha com os nomes, na ordem em que chegaram', () => {
    const notices = [
      { ref: sameAgent.ref, message: 'Copiado.' },
      { ref: null, message: 'O membro QA não leva o disparo.' },
      { ref: otherAgent.ref, message: 'Copiado.' }
    ]
    expect(groupNotices(notices, preview().items)).toEqual([
      { message: 'Copiado.', names: ['Dev', 'QA'] },
      { message: 'O membro QA não leva o disparo.', names: [] }
    ])
  })

  it('num pacote de um item só, o nome não se repete no aviso', () => {
    expect(groupNotices([{ ref: skill.ref, message: 'Copiada.' }], [skill])).toEqual([
      { message: 'Copiada.', names: [] }
    ])
  })

  it('a agenda vira um aviso com o nome de cada workflow', () => {
    expect(scheduleNotice(preview())).toBeNull()
    expect(scheduleNotice(preview({ schedules: [flow.ref] }))).toEqual({
      message: 'A agenda entra desligada. Ligue no workflow quando quiser.',
      names: ['Entregar']
    })
    expect(scheduleNotice(preview({ schedules: [flow.ref, 'workflow-9'] }))?.message).toBe(
      'As agendas entram desligadas. Ligue em cada workflow quando quiser.'
    )
  })
})

describe('escolhas e permissões', () => {
  const asking = preview({
    full_access: [team.ref, flow.ref],
    tools: [{ ref: sameAgent.ref, rules: ['Bash'] }]
  })

  it('nome repetido igual começa em usar; diferente, em criar; sem repetição, sem escolha', () => {
    expect(defaultChoices(preview().items)).toEqual({ 'agent-1': 'usar', 'agent-2': 'criar' })
  })

  it('o item trocado para usar sai do pedido de permissões', () => {
    const used = permissionRequests(asking, { 'agent-1': 'usar' })
    expect(used?.fullAccess.map((i) => i.name)).toEqual(['Squad', 'Entregar'])
    expect(used?.tools).toEqual([])
    expect(permissionRequests(asking, { 'agent-1': 'criar' })?.tools).toEqual([
      { item: sameAgent, rules: ['Bash'] }
    ])
    expect(permissionRequests(preview(), {})).toBeNull()
  })

  it('o título diz o que o pacote pede', () => {
    const titleOf = (p: ImportPreview): string => permissionTitle(permissionRequests(p, {})!)
    expect(titleOf(asking)).toBe('Este pacote pede acesso total e ferramentas liberadas')
    expect(titleOf({ ...asking, tools: [] })).toBe('Este pacote pede acesso total')
    expect(titleOf({ ...asking, full_access: [] })).toBe('Este pacote pede ferramentas liberadas')
  })

  it('quando o último pedido sai, a caixa volta desmarcada e fica assim se ele voltar', () => {
    const toolsOnly = { ...asking, full_access: [] }
    const marked = { choices: { 'agent-1': 'criar' as const }, keep: true }
    const gone = chooseItem(toolsOnly, marked, 'agent-1', 'usar')
    expect(gone).toEqual({ choices: { 'agent-1': 'usar' }, keep: false })
    expect(chooseItem(toolsOnly, gone, 'agent-1', 'criar').keep).toBe(false)
    expect(chooseItem(asking, marked, 'agent-1', 'usar').keep).toBe(true)
  })

  it('só manda manter permissões com pedido na tela', () => {
    const toolsOnly = { ...asking, full_access: [] }
    const keepOf = (choice: 'criar' | 'usar'): boolean =>
      importInput(toolsOnly, { choices: { 'agent-1': choice }, keep: true }).keep_permissions
    expect(keepOf('criar')).toBe(true)
    expect(keepOf('usar')).toBe(false)
    expect(importInput(toolsOnly, { choices: {}, keep: false })).toEqual({
      token: 't',
      choices: {},
      keep_permissions: false
    })
  })
})

describe('sucesso', () => {
  const result = (
    kind: PackageKind,
    created: Partial<ImportResult['created']>,
    reused = 0
  ): ImportResult => ({
    root: { kind, id: 1, route: '/' },
    created: { team: 0, workflow: 0, agent: 0, skill: 0, ...created },
    reused
  })

  it('conta o que entrou além do item e o que foi reaproveitado', () => {
    expect(
      successText(team, result('team', { team: 1, workflow: 2, agent: 8, skill: 15 }, 1))
    ).toBe(
      'Time Squad importado, com 2 workflows, 8 agentes e 15 skills. 1 item seu foi reaproveitado.'
    )
    expect(successText(flow, result('workflow', { workflow: 1 }, 2))).toBe(
      'Workflow Entregar importado. 2 itens seus foram reaproveitados.'
    )
    expect(successText(skill, result('skill', { skill: 1 }))).toBe('Skill tdd importada.')
  })

  it('item que você já tinha não diz que importou', () => {
    expect(successText(skill, result('skill', {}, 1))).toBe(
      'Você já tinha a skill tdd. Nada mudou.'
    )
    expect(successText(sameAgent, result('agent', { skill: 2 }, 1))).toBe(
      'Você já tinha o agente Dev. O resto entrou: 2 skills.'
    )
  })
})

describe('erros', () => {
  it('cada erro tem título e saída próprios', () => {
    expect(failureView('preview', 'not_found', 'skill')).toEqual({
      title: 'Esta skill não existe mais',
      keepsPreview: false,
      retry: false
    })
    expect(failureView('preview', 'claude_missing', 'team')).toEqual({
      title: 'Falta um arquivo do Claude Code',
      keepsPreview: false,
      retry: true
    })
    expect(failureView('preview', 'too_large', 'team')).toEqual({
      title: 'O pacote ficou grande demais',
      keepsPreview: false,
      retry: true
    })
    expect(failureView('preview', 'invalid', 'team').title).toBe(
      'Este pacote não poderia ser importado'
    )
    expect(failureView('save', 'io', 'team')).toEqual({
      title: 'Não deu para salvar o arquivo',
      keepsPreview: true,
      retry: false
    })
    expect(failureView('open', 'io').title).toBe('Não deu para ler o arquivo')
    expect(failureView('open', 'invalid').title).toBe('Este arquivo não pode ser importado')
    expect(failureView('open', 'newer_version').title).toBe('Este pacote é de uma Pamis mais nova')
    expect(failureView('open', 'too_large').title).toBe('O arquivo passa de 10 MB')
    expect(failureView('import', 'expired')).toMatchObject({
      title: 'A prévia venceu',
      keepsPreview: false
    })
    expect(failureView('import', 'not_found').title).toBe(
      'Um item que você escolheu usar não existe mais'
    )
    expect(failureView('import', 'io')).toMatchObject({
      title: 'A importação falhou',
      keepsPreview: true
    })
  })
})
