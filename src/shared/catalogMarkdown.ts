import { markdownToProsemirror, type PMDoc } from './markdownToProsemirror'
import { prosemirrorToMarkdown } from './notesMarkdown'

export interface CatalogDoc {
  doc: PMDoc
  frontmatter: string
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?---[ \t]*(?:\r?\n|$)/

export const stripFrontmatter = (markdown: string): string => markdown.replace(FRONTMATTER, '')

export function markdownToCatalogDoc(markdown: string): CatalogDoc {
  const match = FRONTMATTER.exec(markdown)
  const frontmatter = match ? match[0].replace(/^\uFEFF/, '').trimEnd() : ''
  const doc = markdownToProsemirror(stripFrontmatter(markdown))
  if (!doc.content.length) doc.content = [{ type: 'paragraph' }]
  return { doc, frontmatter }
}

export function catalogDocToMarkdown(json: string, frontmatter = ''): string {
  const body = prosemirrorToMarkdown(json, undefined, { mentionLinks: true })
  if (!frontmatter) return body
  return body ? `${frontmatter}\n\n${body}` : frontmatter
}
