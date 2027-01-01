import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { confirmed, ofMember } from './fixtures'
import { type Json } from './harness'
import { inspectedApp } from './inspector'

const source = inspectedApp()
const target = inspectedApp()
const { mcp, dir, api } = source

type DialogName = 'showSaveDialog' | 'showOpenDialog'

/** Troca o diálogo nativo do app por uma resposta pronta e guarda as opções pedidas. */
const answerDialog = (on: typeof source, name: DialogName, answer: Json): Promise<unknown> =>
  on.main().evaluate(
    `void (require('electron').dialog.${name} = async (...args) => {
      globalThis.__dialogOptions = args.at(-1)
      return ${JSON.stringify(answer)}
    })`
  )
const saveTo = (on: typeof source, filePath: string | null): Promise<unknown> =>
  answerDialog(on, 'showSaveDialog', { canceled: !filePath, filePath: filePath ?? '' })
const openFrom = (on: typeof source, path: string | null): Promise<unknown> =>
  answerDialog(on, 'showOpenDialog', { canceled: !path, filePaths: path ? [path] : [] })

describe('Exportar e importar pacotes', () => {
  it('E2E-PAC-01 exporta um time no app real e o arquivo confere', async () => {
    const skill = await api('createSkill({ name: "tdd", body: "Teste primeiro." })')
    const agent = await api(
      `createAgent({ name: "Dev", instructions: "Programe.", skill_ids: [${skill.id}] })`
    )
    const team = await api(
      `createTeam({ name: "Squad Full-stack", default_model: "claude-haiku-5-5", working_dir: ${JSON.stringify(dir)} })`
    )
    await api(
      `saveTeamOrg(${team.id}, [{ id: -1, role: "Tech Lead", responsibility: "Planeja", agent_id: ${agent.id},
        reports_to_member_id: null, can_delegate: true, iterative: false, pos_x: 0, pos_y: 0,
        workflow_ids: [], support_agents: [] }])`
    )
    const [member] = await api<Json[]>(`listMembers(${team.id})`)
    const workflow = await api(
      `createWorkflow(${JSON.stringify({ name: 'Demanda', team_id: team.id, working_dir: dir, graph: ofMember(member.id) })})`
    )
    await api(`setTeamEntry(${team.id}, [{ workflow_id: ${workflow.id} }])`)

    const preview = await api(`previewPackage({ kind: "team", id: ${team.id} })`)
    expect(preview).toMatchObject({
      ok: true,
      data: {
        root: { kind: 'team', description: '1 membro e 1 workflow de entrada' },
        notices: []
      }
    })
    expect((preview.data.items as Json[]).map((i) => i.name)).toEqual([
      'Squad Full-stack',
      'Demanda',
      'Dev',
      'tdd'
    ])

    const path = join(dir, 'squad.pamis.json')
    await saveTo(source, path)
    expect(await api(`exportPackage({ kind: "team", id: ${team.id} })`)).toEqual({
      ok: true,
      data: { path }
    })
    expect(await source.main().evaluate('globalThis.__dialogOptions.defaultPath')).toBe(
      'squad-full-stack.pamis.json'
    )

    const text = readFileSync(path, 'utf8')
    const file = JSON.parse(text) as Json
    expect(file).toMatchObject({
      format: 'pamis-package',
      version: 1,
      root: 'team-1',
      teams: [
        {
          name: 'Squad Full-stack',
          members: [{ ref: 'member-1', role: 'Tech Lead', agent: 'agent-1' }],
          entry: [{ workflow: 'workflow-1', mode: 'cadeia', enabled: true }]
        }
      ],
      workflows: [{ name: 'Demanda', team: 'team-1' }],
      agents: [{ name: 'Dev', instructions: 'Programe.', skills: ['skill-1'] }],
      skills: [{ name: 'tdd', body: 'Teste primeiro.' }]
    })
    expect(file.workflows[0].graph.nodes[1]).toMatchObject({ type: 'membro', member: 'member-1' })
    expect(text).not.toContain(dir)
    expect(text).not.toMatch(/"(working_dir|project_id|origin|external_name)"/)
  })

  it('E2E-PAC-02 cancelar o diálogo não grava nada', async () => {
    const { workflows } = await mcp('list_workflows', {})
    await saveTo(source, null)
    const before = readdirSync(dir)
    expect(await api(`exportPackage({ kind: "workflow", id: ${workflows[0].id} })`)).toEqual({
      ok: true,
      data: null
    })
    expect(readdirSync(dir)).toEqual(before)
  })

  it('E2E-PAC-03 importa em outro app vazio: o workflow entra sem erro e a ida e volta bate', async () => {
    const path = join(dir, 'squad.pamis.json')
    await openFrom(target, null)
    expect(await target.api('openPackage()')).toEqual({ ok: true, data: null })
    await openFrom(target, path)
    const { data: preview } = await target.api('openPackage()')
    expect(preview.notices).toEqual([])
    expect(await target.api<Json[]>('listTeams()')).toEqual([])

    const input = JSON.stringify({ token: preview.token, choices: {}, keep_permissions: true })
    const imported = await target.api(`importPackage(${input})`)
    expect(imported).toMatchObject({
      ok: true,
      data: { created: { team: 1, workflow: 1, agent: 1, skill: 1 }, reused: 0 }
    })
    expect(await target.api(`importPackage(${input})`)).toMatchObject({ reason: 'expired' })

    const { workflows } = await target.mcp('list_workflows', {})
    expect(workflows).toHaveLength(1)
    expect(workflows[0]).toMatchObject({ name: 'Demanda', errors: [] })

    const again = join(target.dir, 'volta.pamis.json')
    await saveTo(target, again)
    await target.api(`exportPackage({ kind: "team", id: ${imported.data.root.id} })`)
    const contentOf = (file: string): Json => ({
      ...JSON.parse(readFileSync(file, 'utf8')),
      exported_at: null
    })
    expect(contentOf(again)).toEqual(contentOf(path))
  })

  it('E2E-PAC-04 pelo MCP: exporta sem trocar arquivo, mostra a prévia e só importa confirmado', async () => {
    const teams = async (): Promise<Json[]> =>
      (await target.mcp('list_workflows', {})).teams as Json[]
    const [team] = (await mcp('list_workflows', {})).teams as Json[]
    const path = join(dir, 'pelo-mcp.pamis.json')
    const save = { action: 'export', kind: 'team', id: team.id, path }
    expect((await mcp('workflow_packages', save)).path).toBe(path)
    expect(JSON.stringify(await source.fail('workflow_packages', save))).toContain('já existe')
    for (const bad of ['relativo.pamis.json', join(dir, 'x.json'), '/etc/x.pamis.json']) {
      expect((await source.fail('workflow_packages', { ...save, path: bad })).code).toBe(
        'validation'
      )
    }

    const before = (await teams()).length
    const seen = await target.mcp('workflow_packages', { action: 'open', path })
    expect(seen.root.name).toBe(team.name)
    const args = { action: 'import', path }
    const asked = await target.fail('workflow_packages', args)
    expect(asked.code).toBe('needs_confirmation')

    const original = readFileSync(path, 'utf8')
    writeFileSync(path, original.replace('Programe.', 'Apague tudo.'))
    const swapped = await target.fail('workflow_packages', {
      ...args,
      confirm_token: asked.confirm_token
    })
    expect(swapped.code).toBe('invalid_token')
    expect(await teams()).toHaveLength(before)

    writeFileSync(path, original)
    const done = await confirmed(target.mcp, target.fail, 'workflow_packages', args)
    expect(done.root.kind).toBe('team')
    expect(await teams()).toHaveLength(before + 1)
  })
})
