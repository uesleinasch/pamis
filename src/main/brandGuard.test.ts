import { readdirSync, readFileSync } from 'fs'
import { join, relative } from 'path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
const OLD_NAMES = /CrafyTask|TickTask/

const SCANNED = [
  'src/renderer/index.html',
  'src/renderer/src',
  'src/main',
  'src/preload',
  'src/mcp-bridge',
  'src/shared'
]

const ALLOWED: { file: string; text: string }[] = [
  {
    file: 'src/renderer/src/components/shell/BrandNoticeModal.tsx',
    text: 'CrafyTask agora é Pamis'
  },
  { file: 'src/main/index.ts', text: "app.setName('TickTask App')" },
  { file: 'src/main/handy.ts', text: "'User-Agent': 'CrafyTask'" },
  // Nomes antigos só para achar e renomear a agenda do Google e a raiz do Notion de quem já usava.
  { file: 'src/main/gcalPlan.ts', text: "LEGACY_CALENDAR_NAME = 'TickTask'" },
  {
    file: 'src/main/notionNotebookPlan.ts',
    text: "LEGACY_NOTEBOOKS_ROOT_TITLE = 'Cadernos TickTask'"
  }
]

function sourceFiles(entry: string): string[] {
  const full = join(ROOT, entry)
  if (entry.endsWith('.html')) return [full]
  return readdirSync(full, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => join(full, name))
}

function isComment(line: string): boolean {
  return /^\s*(\/\/|\/?\*)/.test(line)
}

describe('nome antigo fora do texto visível', () => {
  it('nenhum CrafyTask ou TickTask no renderer e no main, fora das exceções técnicas', () => {
    const found: string[] = []
    for (const file of SCANNED.flatMap(sourceFiles)) {
      const path = relative(ROOT, file)
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (!OLD_NAMES.test(line) || isComment(line)) return
          if (ALLOWED.some((a) => a.file === path && line.includes(a.text))) return
          found.push(`${path}:${i + 1}: ${line.trim()}`)
        })
    }
    expect(found).toEqual([])
  })
})
