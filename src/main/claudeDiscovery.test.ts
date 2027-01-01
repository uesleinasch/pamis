import { describe, expect, it } from 'vitest'
import {
  claudeAgentDefinition,
  claudeAgentDefinitions,
  discoverClaude,
  discoverClaudeTools,
  isDiscoveredFile,
  parseFrontmatter,
  type DiscoveryFs
} from './claudeDiscovery'

function memoryFs(files: Record<string, string>, links: Record<string, string> = {}): DiscoveryFs {
  return {
    readDir: (path) => {
      const prefix = `${path}/`
      const names = Object.keys(files)
        .filter((f) => f.startsWith(prefix))
        .map((f) => f.slice(prefix.length).split('/')[0])
      return [...new Set(names)]
    },
    readFile: (path) => files[path] ?? null,
    realPath: (path) => {
      const link = Object.keys(links).find((l) => path === l || path.startsWith(`${l}/`))
      return link ? links[link] + path.slice(link.length) : path
    }
  }
}

describe('parseFrontmatter', () => {
  it('lê chaves simples, aspas e valor em bloco', () => {
    const text = [
      '---',
      'name: revisor',
      'description: "Revisa: código e testes"',
      'model: haiku',
      'notes: >',
      '  linha um',
      '  linha dois',
      '---',
      '# Corpo',
      'name: ignorado'
    ].join('\n')
    expect(parseFrontmatter(text)).toEqual({
      name: 'revisor',
      description: 'Revisa: código e testes',
      model: 'haiku',
      notes: 'linha um linha dois'
    })
  })

  it('sem frontmatter devolve vazio', () => {
    expect(parseFrontmatter('# Só corpo')).toEqual({})
  })
})

describe('discoverClaude', () => {
  const home = '/h'
  const files = {
    '/h/.claude/agents/revisor.md':
      '---\nname: revisor\ndescription: Revisa\nmodel: inherit\n---\n',
    '/h/.claude/agents/sem-meta.md': '# sem frontmatter',
    '/h/.claude/agents/leia-me.txt': 'ignorado',
    '/h/.claude/skills/grill/SKILL.md': '---\nname: grilling\ndescription: Pergunta\n---\n',
    '/h/.claude/skills/vazia/outro.md': 'sem SKILL.md',
    '/p/.claude/agents/local.md': '---\ndescription: Do projeto\nmodel: sonnet\n---\n',
    '/h/.claude/plugins/installed_plugins.json': JSON.stringify({
      version: 2,
      plugins: {
        'ctx@market': [{ scope: 'user', installPath: '/plug/ctx' }],
        'front@market': [{ scope: 'project', projectPath: '/p', installPath: '/plug/front' }],
        'outro@market': [{ scope: 'project', projectPath: '/x', installPath: '/plug/outro' }],
        'off@market': [{ scope: 'user', installPath: '/plug/off' }],
        'semchave@market': [{ scope: 'user', installPath: '/plug/semchave' }],
        'projoff@market': [{ scope: 'project', projectPath: '/p', installPath: '/plug/projoff' }]
      }
    }),
    '/h/.claude/settings.json': JSON.stringify({
      enabledPlugins: { 'ctx@market': true, 'off@market': false, 'projoff@market': true }
    }),
    '/p/.claude/settings.json': JSON.stringify({ enabledPlugins: { 'front@market': true } }),
    '/p/.claude/settings.local.json': JSON.stringify({
      enabledPlugins: { 'projoff@market': false }
    }),
    '/plug/off/agents/desligado.md': '---\nname: desligado\n---\n',
    '/plug/semchave/agents/sem-chave.md': '---\nname: sem-chave\n---\n',
    '/plug/projoff/agents/proj-off.md': '---\nname: proj-off\n---\n',
    '/plug/ctx/skills/ctx-stats/SKILL.md': '---\nname: ctx-stats\ndescription: Estatística\n---\n',
    '/plug/front/agents/designer.md': '---\nname: designer\n---\n',
    '/plug/outro/agents/nao.md': '---\nname: nao\n---\n'
  }

  const projects = [{ name: 'Loja', dir: '/p' }]

  it('junta usuário, projeto e plugins do escopo certo', () => {
    const result = discoverClaude({ home, projects, fs: memoryFs(files) })
    expect(result.agents.map((a) => [a.name, a.source, a.model])).toEqual([
      ['front:designer', 'plugin', null],
      ['local', 'projeto', 'sonnet'],
      ['revisor', 'usuario', null],
      ['sem-meta', 'usuario', null]
    ])
    expect(result.skills.map((s) => [s.name, s.source, s.plugin, s.description])).toEqual([
      ['ctx:ctx-stats', 'plugin', 'ctx', 'Estatística'],
      ['grilling', 'usuario', null, 'Pergunta']
    ])
    expect(result.agents.find((a) => a.name === 'revisor')?.path).toBe(
      '/h/.claude/agents/revisor.md'
    )
    expect(result.agents.find((a) => a.name === 'local')?.project).toBe('Loja')
    expect(result.agents.find((a) => a.name === 'revisor')?.project).toBeNull()
  })

  it('lê a pasta de cada projeto uma vez e não relê o ~/.claude', () => {
    const result = discoverClaude({
      home,
      projects: [
        { name: 'Loja', dir: '/p/' },
        { name: 'Loja de novo', dir: '/p' },
        { name: 'Casa', dir: '/h' },
        { name: 'Site', dir: '/s' }
      ],
      fs: memoryFs({
        ...files,
        '/s/.claude/skills/deploy/SKILL.md': '---\nname: deploy\n---\n',
        '/s/.claude/agents/revisor.md': '---\nname: revisor\n---\n'
      })
    })
    expect(result.agents.map((a) => [a.name, a.source, a.project])).toEqual([
      ['front:designer', 'plugin', null],
      ['local', 'projeto', 'Loja'],
      ['revisor', 'usuario', null],
      ['sem-meta', 'usuario', null]
    ])
    expect(result.skills.find((s) => s.name === 'deploy')).toMatchObject({
      source: 'projeto',
      project: 'Site',
      path: '/s/.claude/skills/deploy/SKILL.md'
    })
  })

  it('só aceita arquivo achado na busca', () => {
    const result = discoverClaude({ home, projects: [], fs: memoryFs(files) })
    expect(isDiscoveredFile(result, '/h/.claude/agents/revisor.md')).toBe(true)
    expect(isDiscoveredFile(result, '/h/.ssh/id_rsa')).toBe(false)
    expect(isDiscoveredFile(result, 42)).toBe(false)
  })

  it('sem projetos ignora o projeto e os plugins de projeto', () => {
    const result = discoverClaude({ home, projects: [], fs: memoryFs(files) })
    expect(result.agents.map((a) => a.name)).toEqual(['revisor', 'sem-meta'])
  })

  it('tolera installed_plugins.json inválido', () => {
    const result = discoverClaude({
      home,
      projects: [],
      fs: memoryFs({ '/h/.claude/plugins/installed_plugins.json': '{' })
    })
    expect(result).toEqual({ agents: [], skills: [] })
  })
})

describe('ferramentas para recomendar', () => {
  const home = '/h'
  const skill = (name: string): string => `---\nname: ${name}\ndescription: Sobre ${name}\n---\n`
  const withPlugin = (
    manifest: Record<string, unknown>,
    files: Record<string, string> = {}
  ): Record<string, string> => ({
    '/h/.claude/plugins/installed_plugins.json': JSON.stringify({
      plugins: { 'kit@loja': [{ scope: 'user', installPath: '/plug/kit' }] }
    }),
    '/h/.claude/settings.json': JSON.stringify({ enabledPlugins: { 'kit@loja': true } }),
    '/plug/kit/.claude-plugin/plugin.json': JSON.stringify({ name: 'kit', ...manifest }),
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`/plug/kit/${path}`, text]))
  })
  const tools = (
    files: Record<string, string>,
    links?: Record<string, string>
  ): ReturnType<typeof discoverClaudeTools> =>
    discoverClaudeTools({
      home,
      projects: [{ name: 'Loja', dir: '/p' }],
      fs: memoryFs(files, links)
    })
  const ids = (files: Record<string, string>, links?: Record<string, string>): string[] =>
    tools(files, links).map((t) => t.id)

  it.each([
    ['texto', './extra/'],
    ['lista', ['./extra/um', './extra/dois']]
  ])('soma as skills declaradas em %s às da pasta padrão', (_, skills) => {
    const files = withPlugin(
      { skills },
      {
        'skills/base/SKILL.md': skill('base'),
        'extra/um/SKILL.md': skill('um'),
        'extra/dois/SKILL.md': skill('dois')
      }
    )
    expect(ids(files)).toEqual(['plugin:kit', 'skill:kit:base', 'skill:kit:dois', 'skill:kit:um'])
    expect(
      discoverClaude({ home, projects: [], fs: memoryFs(files) }).skills.map((s) => s.name)
    ).toEqual(['kit:base', 'kit:dois', 'kit:um'])
  })

  it('o prefixo é o nome do manifesto, não o da instalação', () => {
    expect(ids(withPlugin({ name: 'outro' }, { 'skills/a/SKILL.md': skill('a') }))).toEqual([
      'plugin:outro',
      'skill:outro:a'
    ])
  })

  it('lê a skill única na raiz do plugin', () => {
    expect(ids(withPlugin({}, { 'SKILL.md': '# sem nome' }))).toContain('skill:kit:kit')
  })

  it('agentes e comandos declarados substituem a pasta padrão', () => {
    const files = {
      'agents/fora.md': skill('fora'),
      'commands/fora.md': 'x',
      'outros/dentro.md': skill('dentro')
    }
    expect(
      ids(withPlugin({ agents: './outros/dentro.md', commands: ['./outros/'] }, files))
    ).toEqual(['plugin:kit', 'agent:kit:dentro', 'command:kit:dentro'])
  })

  it('lê comandos do usuário, do projeto, em subpasta e em mapa', () => {
    const found = tools({
      ...withPlugin({
        commands: { status: { source: './c/s.md' }, sobre: { content: 'x', description: 'Conta' } }
      }),
      '/plug/kit/c/s.md': skill('ignorado'),
      '/h/.claude/commands/deploy.md': '---\ndescription: Publica\n---\n',
      '/p/.claude/commands/front/tela.md': 'sem descrição'
    })
    expect(found.map((t) => [t.id, t.source, t.plugin, t.project, t.description])).toEqual([
      ['command:deploy', 'usuario', null, null, 'Publica'],
      ['command:front:tela', 'projeto', null, 'Loja', ''],
      ['plugin:kit', 'usuario', null, null, ''],
      ['command:kit:sobre', 'plugin', 'kit', null, 'Conta'],
      ['command:kit:status', 'plugin', 'kit', null, 'Sobre ignorado']
    ])
  })

  it.each([
    ['objeto', { a: {} }, {}],
    ['arquivo', './conf/mcp.json', { 'conf/mcp.json': '{"mcpServers":{"a":{}}}' }],
    ['pasta padrão', undefined, { '.mcp.json': '{"mcpServers":{"a":{}}}' }]
  ])('acha o servidor MCP do plugin em %s', (_, mcpServers, files) => {
    expect(ids(withPlugin({ mcpServers }, files))).toEqual(['plugin:kit', 'mcp:kit:a'])
  })

  it('só o nome do servidor MCP sai da configuração', () => {
    const secret = 'segredo-123'
    const server = {
      command: `/bin/${secret}`,
      args: ['--token', secret],
      env: { TOKEN: secret },
      headers: { Authorization: secret },
      url: `https://x/?k=${secret}`
    }
    const found = tools({
      ...withPlugin({ mcpServers: { plug: server } }),
      '/h/.claude.json': JSON.stringify({
        mcpServers: { pamis: server },
        projects: {
          '/p': { mcpServers: { local: server } },
          '/x': { mcpServers: { alheio: server } }
        }
      }),
      '/p/.mcp.json': JSON.stringify({ mcpServers: { time: server } })
    })
    expect(found.filter((t) => t.kind === 'mcp').map((t) => [t.name, t.source])).toEqual([
      ['kit:plug', 'plugin'],
      ['local', 'projeto'],
      ['pamis', 'usuario'],
      ['time', 'projeto']
    ])
    expect(JSON.stringify(found)).not.toContain(secret)
  })

  it.each([
    ['texto', './h/m.json'],
    ['lista', ['./h/comum.json', './h/m.json']]
  ])('plugin com modules nos hooks em %s aparece só como mod', (_, hooks) => {
    const files = { 'h/m.json': '{"modules":["./r.tsx"]}', 'h/comum.json': '{"hooks":{}}' }
    expect(ids(withPlugin({ hooks }, files))).toEqual(['mod:kit'])
    expect(ids(withPlugin({ hooks: './h/comum.json' }, files))).toEqual(['plugin:kit'])
  })

  it('ignora caminho que sai da pasta do plugin', () => {
    const outside = {
      '/fora/s/SKILL.md': skill('vazou'),
      '/fora/vazou.md': skill('vazou'),
      '/fora/mcp.json': '{"mcpServers":{"vazou":{}}}',
      '/plug/kit/link/s/SKILL.md': skill('vazou')
    }
    for (const path of ['./../../fora', '/fora', '../../fora', './link'])
      expect(
        ids(
          {
            ...withPlugin({
              skills: path,
              commands: path,
              agents: `${path}/vazou.md`,
              mcpServers: `${path}/mcp.json`
            }),
            ...outside
          },
          { '/plug/kit/link': '/fora' }
        ),
        path
      ).toEqual(['plugin:kit'])
  })

  it('JSON ruim num lugar não derruba o resto', () => {
    expect(
      ids({
        ...withPlugin({}, { 'commands/ok.md': 'x', '.mcp.json': '{', 'hooks/hooks.json': '[' }),
        '/plug/kit/.claude-plugin/plugin.json': '{',
        '/h/.claude.json': 'null',
        '/p/.mcp.json': '{"mcpServers":[]}',
        '/p/.claude/skills/boa/SKILL.md': skill('boa')
      })
    ).toEqual(['skill:boa', 'plugin:kit', 'command:kit:ok'])
  })
})

describe('agentes do Claude Code no --agents do passo enxuto', () => {
  const home = '/h'
  const files = {
    '/h/.claude/agents/design-reviewer.md':
      '---\nname: design-reviewer\ndescription: Revisa design\ntools: Read, Grep, Bash(git diff:*)\nmodel: inherit\n---\n\nVocê revisa o design.\n',
    '/h/.claude/plugins/installed_plugins.json': JSON.stringify({
      version: 2,
      plugins: { 'feature-dev@market': [{ scope: 'user', installPath: '/plug/fd' }] }
    }),
    '/h/.claude/settings.json': JSON.stringify({ enabledPlugins: { 'feature-dev@market': true } }),
    '/plug/fd/agents/code-reviewer.md':
      '---\nname: code-reviewer\ndescription: Revisa código\nmodel: sonnet\ndisallowedTools:\n  - Write\n  - Edit\n---\nVocê revisa código.'
  }
  const fs = memoryFs(files)
  const found = discoverClaude({ home, projects: [], fs }).agents

  it('lê o texto, as ferramentas e o modelo do arquivo; inherit não vira modelo', () => {
    expect(claudeAgentDefinition(files['/h/.claude/agents/design-reviewer.md'])).toEqual({
      description: 'Revisa design',
      prompt: 'Você revisa o design.',
      tools: ['Read', 'Grep', 'Bash(git diff:*)']
    })
  })

  it('usuário e plugin entram pelo nome do Claude Code; local e sumido ficam fora', () => {
    const defs = claudeAgentDefinitions(
      [
        { source: 'claude', external_name: 'design-reviewer' },
        { source: 'claude', external_name: ' feature-dev:code-reviewer ' },
        { source: 'claude', external_name: 'sumiu' },
        { source: 'local', external_name: null },
        null
      ],
      found,
      fs
    )
    expect(defs).toEqual({
      'design-reviewer': {
        description: 'Revisa design',
        prompt: 'Você revisa o design.',
        tools: ['Read', 'Grep', 'Bash(git diff:*)']
      },
      'feature-dev:code-reviewer': {
        description: 'Revisa código',
        prompt: 'Você revisa código.',
        disallowedTools: ['Write', 'Edit'],
        model: 'sonnet'
      }
    })
  })
})
