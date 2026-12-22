import { describe, expect, it } from 'vitest'
import { catalogDocToMarkdown, markdownToCatalogDoc } from './catalogMarkdown'

function roundTrip(markdown: string): string {
  const { doc, frontmatter } = markdownToCatalogDoc(markdown)
  return catalogDocToMarkdown(JSON.stringify(doc), frontmatter)
}

const BODY = [
  '## Papel',
  'Você revisa o diff contra as notas de @[Revisar PR](task:12).',
  '- Liste por **gravidade**, com `arquivo:linha`.\n- Não reescreva o código.',
  '1. Leia as notas.\n2. Rode os testes.',
  '```bash\nnpm run typecheck\n```'
].join('\n\n')

describe('markdownToCatalogDoc / catalogDocToMarkdown', () => {
  it('ida e volta das instruções sem perder blocos nem menções', () => {
    expect(roundTrip(BODY)).toBe(BODY)
  })

  it('o frontmatter de skill fica fora do editor e volta igual', () => {
    const skill = `---\nname: revisar-pr\ndescription: "Revisa o PR"\n---\n\n${BODY}`
    const { doc, frontmatter } = markdownToCatalogDoc(skill)
    expect(frontmatter).toBe('---\nname: revisar-pr\ndescription: "Revisa o PR"\n---')
    expect(JSON.stringify(doc)).not.toContain('revisar-pr')
    expect(roundTrip(skill)).toBe(skill)
  })

  it('frontmatter sem corpo e texto vazio', () => {
    expect(roundTrip('---\nname: x\n---\n')).toBe('---\nname: x\n---')
    const empty = markdownToCatalogDoc('')
    expect(empty.doc.content).toEqual([{ type: 'paragraph' }])
    expect(catalogDocToMarkdown(JSON.stringify(empty.doc))).toBe('')
  })

  it('linha --- no meio do texto não é frontmatter', () => {
    const text = 'Antes\n\n---\n\nDepois'
    expect(markdownToCatalogDoc(text).frontmatter).toBe('')
  })
})
