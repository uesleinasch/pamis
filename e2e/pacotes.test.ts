import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ofMember } from './fixtures'
import { freePort } from './freePort'
import { e2eApp, until, type Json } from './harness'
import { connectInspector, type MainInspector } from './inspector'

const inspect = { port: 0 }
// Registrado antes do e2eApp: a porta precisa existir quando o app sobe.
beforeAll(async () => {
  inspect.port = await freePort()
})

const app = e2eApp({ env: () => ({ NODE_OPTIONS: `--inspect=127.0.0.1:${inspect.port}` }) })
const { mcp, dir } = app

let main: MainInspector
beforeAll(async () => {
  main = await connectInspector(inspect.port)
  await until('a janela principal com o preload', () => api('listTeams()'))
})
afterAll(() => main?.close())

/** Chama `window.api` na janela principal, como a tela faz. */
const api = <T = Json>(call: string): Promise<T> =>
  main.evaluate<T>(
    `require('electron').BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(`window.api.${call}`)})`
  )

const answerSaveDialog = (filePath: string | null): Promise<unknown> =>
  main.evaluate(
    `void (require('electron').dialog.showSaveDialog = async (_, o) => {
      globalThis.__saveOptions = o
      return ${JSON.stringify(filePath ? { canceled: false, filePath } : { canceled: true, filePath: '' })}
    })`
  )

describe('Exportar pacotes', () => {
  it('E2E-PAC-01 exporta um time no app real e o arquivo confere', async () => {
    const skill = await api('createSkill({ name: "tdd", body: "Teste primeiro." })')
    const agent = await api(
      `createAgent({ name: "Dev", instructions: "Programe.", skill_ids: [${skill.id}] })`
    )
    const team = await api(
      `createTeam({ name: "Squad Full-stack", working_dir: ${JSON.stringify(dir)} })`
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
    await answerSaveDialog(path)
    expect(await api(`exportPackage({ kind: "team", id: ${team.id} })`)).toEqual({
      ok: true,
      data: { path }
    })
    expect(await main.evaluate('globalThis.__saveOptions.defaultPath')).toBe(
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
    await answerSaveDialog(null)
    const before = readdirSync(dir)
    expect(await api(`exportPackage({ kind: "workflow", id: ${workflows[0].id} })`)).toEqual({
      ok: true,
      data: null
    })
    expect(readdirSync(dir)).toEqual(before)
  })
})
