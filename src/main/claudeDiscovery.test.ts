import { describe, expect, it } from 'vitest'
import {
  discoverClaude,
  isDiscoveredFile,
  parseFrontmatter,
  type DiscoveryFs
} from './claudeDiscovery'

function memoryFs(files: Record<string, string>): DiscoveryFs {
  return {
    readDir: (path) => {
      const prefix = `${path}/`
      const names = Object.keys(files)
        .filter((f) => f.startsWith(prefix))
        .map((f) => f.slice(prefix.length).split('/')[0])
      return [...new Set(names)]
    },
    readFile: (path) => files[path] ?? null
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
