import { describe, expect, it } from 'vitest'
import {
  addedLines,
  docsWarning,
  reviewPrototype,
  reviewSource
} from '../../scripts/design-review.mjs'

interface Finding {
  level: string
  line: number
  rule: string
}

const PAGE = 'src/renderer/src/pages/HojePage.tsx'

const review = (file: string, text: string, lines?: number[]): string[] =>
  reviewSource(file, text, new Set(lines ?? text.split('\n').map((_, i) => i + 1))).map(
    ({ level, line, rule }: Finding) => `${level} ${line} ${rule}`
  )

const prototype = (script: string): string => `<style></style>\n<script>\n${script}\n</script>\n`

describe('design-review', () => {
  it('lê do diff só as linhas adicionadas, com o número na versão nova', () => {
    const diff = [
      `diff --git a/${PAGE} b/${PAGE}`,
      `--- a/${PAGE}`,
      `+++ b/${PAGE}`,
      '@@ -3 +3,2 @@',
      '-velha',
      '+nova',
      '+++ b/isto-e-conteudo',
      '@@ -10,0 +12 @@ function x() {',
      '+outra',
      'diff --git a/a.ts b/a.ts',
      '--- a/a.ts',
      '+++ /dev/null',
      '@@ -1 +0,0 @@',
      '-fim'
    ].join('\n')
    expect([...addedLines(diff)].map(([file, lines]) => [file, [...lines]])).toEqual([
      [PAGE, [3, 4, 12]]
    ])
  })

  it.each([
    ['hex-solto', `<p style={{ color: '#2fbf7f' }} />`],
    ['hex-solto', `<p className="bg-[#fff]" />`],
    ['cor-preset-antd', `<Tag color="success">Ok</Tag>`],
    ['cor-preset-antd', `<Tag color={'blue'}>Ok</Tag>`],
    ['antd-estatico', `import { Button, message } from 'antd'`],
    ['antd-estatico', `Modal.confirm({ title: 'Apagar?' })`],
    ['classe-interna-antd', `el.closest('.ant-modal')`],
    ['asset-remoto', `<img src="https://exemplo.com/a.png" />`]
  ])('acusa %s em %s', (rule, text) => {
    expect(review(PAGE, text)).toEqual([`erro 1 ${rule}`])
  })

  it('acusa hex e fonte remota em CSS', () => {
    expect(
      review(
        'src/renderer/src/assets/main.css',
        "a { color: #fff; }\n@import 'https://f.com/x.css'"
      )
    ).toEqual(['erro 1 hex-solto', 'erro 2 asset-remoto'])
  })

  it.each([
    `const { message } = App.useApp()`,
    `import { App, Button } from 'antd'\nimport { message } from './texts'`,
    `<p>Veja a tarefa #745</p>`,
    `<a href="#tarefas">Tarefas</a>`,
    `<GuideLink href="https://www.notion.so/x">Notion</GuideLink>`,
    `<Button color="danger">Apagar</Button>`
  ])('não acusa %s', (text) => {
    expect(review(PAGE, text)).toEqual([])
  })

  it('ignora linha antiga, teste, tema e código fora do renderer', () => {
    const hex = `const c = '#2fbf7f'`
    expect(review(PAGE, `${hex}\nconst d = 1`, [2])).toEqual([])
    expect(review('src/renderer/src/theme/tokens.ts', hex)).toEqual([])
    expect(review('src/renderer/src/lib/a.test.ts', hex)).toEqual([])
    expect(review('src/main/index.ts', hex)).toEqual([])
  })

  it('exceção exige motivo e continua visível', () => {
    const hex = `const c = '#2fbf7f'`
    expect(review(PAGE, `// design-review-ignore: cor vem do Jira\n${hex}`)).toEqual([
      'exceção 2 hex-solto'
    ])
    expect(review(PAGE, `// design-review-ignore:\n${hex}`)).toEqual(['erro 2 hex-solto'])
  })

  it('protótipo: acusa função que sumiu e aceita função nova', () => {
    const before = prototype('  function TaskPage() {}\n  const ToolRow = ({ a }) => a;')
    expect(reviewPrototype(before, `${before}<!-- fim -->`)).toEqual([])
    const after = prototype('  function TaskPage() {}\n  function Nova() {}')
    expect(reviewPrototype(before, after)).toMatchObject([
      { level: 'erro', rule: 'funcao-removida', fix: expect.stringContaining('ToolRow') }
    ])
    expect(
      reviewPrototype(before, `${after}<!-- design-review-ignore: ToolRow virou Nova -->`)
    ).toMatchObject([{ level: 'exceção', rule: 'funcao-removida' }])
  })

  it('protótipo: acusa script com sintaxe quebrada, na linha dela', () => {
    expect(reviewPrototype('', prototype('const a = 1;\nconst b = ;'))).toMatchObject([
      { level: 'erro', line: 4, rule: 'sintaxe' }
    ])
  })

  it('avisa quando a tela muda e docs/ui não', () => {
    expect(docsWarning([PAGE])).toMatchObject([{ level: 'aviso', rule: 'docs-ui' }])
    expect(docsWarning([PAGE, 'docs/ui/03-hoje.md'])).toEqual([])
    expect(docsWarning(['src/main/index.ts'])).toEqual([])
  })
})
