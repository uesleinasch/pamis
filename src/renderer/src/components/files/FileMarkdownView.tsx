import { useMemo } from 'react'
import { EditorContent, useEditor } from '@tiptap/react'
import type { JSONContent } from '@tiptap/core'
import { markdownToProsemirror } from '@shared/markdownToProsemirror'
import { isSafeHttpUrl } from '@shared/externalUrl'
import { buildViewExtensions } from '@renderer/components/editor/extensions'

export function FileMarkdownView({ text }: { text: string }): React.JSX.Element {
  const doc = useMemo(
    () => markdownToProsemirror(text, { mentionExists: () => false }) as JSONContent,
    [text]
  )
  const editor = useEditor(
    {
      extensions: buildViewExtensions(false),
      content: doc,
      editable: false,
      editorProps: { attributes: { class: 'notes-editor-content' } }
    },
    [doc]
  )

  const onClickCapture = (event: React.MouseEvent): void => {
    const link = (event.target as Element | null)?.closest?.('a')
    if (!link) return
    event.preventDefault()
    const href = link.getAttribute('href')
    if (href && isSafeHttpUrl(href)) void window.api.appOpenExternal(href)
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '20px 24px' }}>
      <div style={{ maxWidth: '68ch', overflowWrap: 'anywhere' }} onClickCapture={onClickCapture}>
        <EditorContent editor={editor} />
      </div>
    </div>
  )
}
