import { readdirSync, readFileSync } from 'fs'
import { builtinModules } from 'module'
import { join, relative } from 'path'
import { describe, expect, it } from 'vitest'
import { CLIENT_HEADER as MAIN_HEADER } from '../main/mcp/clientLabel'
import {
  CODE_ROUTE as MAIN_CODE_ROUTE,
  HOOK_ROUTE as MAIN_HOOK_ROUTE,
  ROUTE as MAIN_ROUTE
} from '../main/mcp/transport'
import { FILE_TOOLS as MAIN_FILE_TOOLS } from '../main/mcp/hookContext'
import {
  CLASSIC_ROUTE,
  CLIENT_HEADER as BRIDGE_HEADER,
  CODE_ROUTE,
  FILE_TOOLS,
  HOOK_ROUTE
} from './protocol'

const SRC = join(__dirname, '..')
const IMPORT = /(?:from\s+|import\s*\(\s*|require\(\s*)['"]([^'"]+)['"]/g

function sources(dir: string): string[] {
  return readdirSync(join(SRC, dir), { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => join(SRC, dir, name))
}

function imports(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(IMPORT)].map((match) => match[1])
}

// A ponte vai para o userData como um arquivo só (ensureBridgeScript). Qualquer módulo que ela
// divida com o main sai do bundle dela como chunk e ela morre com MODULE_NOT_FOUND.
describe('ponte stdio em arquivo único', () => {
  it('só importa módulos do Node e arquivos da própria pasta', () => {
    const foreign = sources('mcp-bridge').flatMap((file) =>
      imports(file)
        .filter(
          (id) => !builtinModules.includes(id.replace(/^node:/, '')) && !/^\.\/[^/]+$/.test(id)
        )
        .map((id) => `${relative(SRC, file)} -> ${id}`)
    )
    expect(foreign).toEqual([])
  })

  it('não é importada pelo main, preload, shared nem renderer', () => {
    const users = ['main', 'preload', 'shared', 'renderer/src'].flatMap((dir) =>
      sources(dir)
        .filter((file) => imports(file).some((id) => id.includes('mcp-bridge/')))
        .map((file) => relative(SRC, file))
    )
    expect(users).toEqual([])
  })

  it('usa o mesmo header de cliente que o servidor', () => {
    expect(MAIN_HEADER).toBe(BRIDGE_HEADER)
  })

  it('usa as mesmas rotas que o servidor', () => {
    expect([CLASSIC_ROUTE, CODE_ROUTE, HOOK_ROUTE]).toEqual([
      MAIN_ROUTE,
      MAIN_CODE_ROUTE,
      MAIN_HOOK_ROUTE
    ])
  })

  it('atende as mesmas ferramentas de arquivo que o servidor', () => {
    expect(FILE_TOOLS).toEqual([...MAIN_FILE_TOOLS])
  })
})
