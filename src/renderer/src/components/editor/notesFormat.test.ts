import { describe, it, expect } from 'vitest'
import { parseNotes, editorJsToProseMirror } from './notesFormat'

describe('parseNotes', () => {
  it('retorna doc vazio para null/invalid', () => {
    expect(parseNotes(null)).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
    expect(parseNotes('{{')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })

  it('passa ProseMirror direto', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph' }] }
    expect(parseNotes(JSON.stringify(doc))).toEqual(doc)
  })

  it('converte Editor.js legado', () => {
    const legacy = { blocks: [{ type: 'paragraph', data: { text: 'oi' } }] }
    const out = parseNotes(JSON.stringify(legacy))
    expect(out.type).toBe('doc')
    expect(out.content?.[0]).toEqual({
      type: 'paragraph',
      content: [{ type: 'text', text: 'oi' }]
    })
  })
})

describe('editorJsToProseMirror', () => {
  it('header vira heading com level clampeado', () => {
    const out = editorJsToProseMirror({
      blocks: [{ type: 'header', data: { text: 'T', level: 5 } }]
    })
    expect(out.content?.[0]).toEqual({
      type: 'heading',
      attrs: { level: 3 },
      content: [{ type: 'text', text: 'T' }]
    })
  })

  it('list unordered vira bulletList', () => {
    const out = editorJsToProseMirror({
      blocks: [
        { type: 'list', data: { style: 'unordered', items: [{ content: 'a' }, { content: 'b' }] } }
      ]
    })
    expect(out.content?.[0].type).toBe('bulletList')
    expect(out.content?.[0].content?.length).toBe(2)
  })

  it('list checklist vira taskList com checked', () => {
    const out = editorJsToProseMirror({
      blocks: [
        {
          type: 'list',
          data: { style: 'checklist', items: [{ content: 'x', meta: { checked: true } }] }
        }
      ]
    })
    const node = out.content?.[0]
    expect(node?.type).toBe('taskList')
    expect(node?.content?.[0]).toMatchObject({ type: 'taskItem', attrs: { checked: true } })
  })

  it('marca inline <b>/<mark>/<a> vira marks', () => {
    const out = editorJsToProseMirror({
      blocks: [{ type: 'paragraph', data: { text: '<b>x</b><mark>y</mark><a href="u">z</a>' } }]
    })
    const inline = out.content?.[0].content
    expect(inline?.[0]).toEqual({ type: 'text', text: 'x', marks: [{ type: 'bold' }] })
    expect(inline?.[1]).toEqual({ type: 'text', text: 'y', marks: [{ type: 'highlight' }] })
    expect(inline?.[2]).toEqual({
      type: 'text',
      text: 'z',
      marks: [{ type: 'link', attrs: { href: 'u' } }]
    })
  })

  it('code vira codeBlock; delimiter vira horizontalRule', () => {
    const out = editorJsToProseMirror({
      blocks: [
        { type: 'code', data: { code: 'a\nb' } },
        { type: 'delimiter', data: {} }
      ]
    })
    expect(out.content?.[0]).toEqual({
      type: 'codeBlock',
      content: [{ type: 'text', text: 'a\nb' }]
    })
    expect(out.content?.[1]).toEqual({ type: 'horizontalRule' })
  })
})

describe('nota legada do Editor.js aberta no editor', () => {
  it('JSON que não é doc nem Editor.js abre vazio em vez de quebrar o editor', () => {
    expect(parseNotes('{"foo":1}')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
    expect(parseNotes('[1,2]')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })

  it('nota legada sem blocos conhecidos vira um parágrafo vazio editável', () => {
    expect(editorJsToProseMirror({ blocks: [{ type: 'embed', data: { url: 'x' } }] })).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph' }]
    })
    expect(editorJsToProseMirror({})).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] })
  })

  it('ata com citação, checklist e lista numerada mantém a estrutura', () => {
    const out = editorJsToProseMirror({
      blocks: [
        { type: 'quote', data: { text: 'Entregar na sexta' } },
        {
          type: 'checklist',
          data: {
            items: [
              { text: 'Revisar PR', checked: true },
              { text: 'Publicar', checked: false }
            ]
          }
        },
        { type: 'list', data: { style: 'ordered', items: ['Abrir', 'Fechar'] } },
        { type: 'paragraph', data: { text: '' } },
        { type: 'code', data: { code: '' } }
      ]
    })
    expect(out.content).toEqual([
      {
        type: 'blockquote',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Entregar na sexta' }] }]
      },
      {
        type: 'taskList',
        content: [
          {
            type: 'taskItem',
            attrs: { checked: true },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Revisar PR' }] }]
          },
          {
            type: 'taskItem',
            attrs: { checked: false },
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Publicar' }] }]
          }
        ]
      },
      {
        type: 'orderedList',
        content: [
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Abrir' }] }]
          },
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fechar' }] }]
          }
        ]
      },
      { type: 'paragraph' },
      { type: 'codeBlock', content: [] }
    ])
  })

  it('checklist da lista nova aceita item como texto ou com checked no próprio item', () => {
    const out = editorJsToProseMirror({
      blocks: [
        {
          type: 'list',
          data: { style: 'checklist', items: ['Solto', { text: 'Feito', checked: true }] }
        }
      ]
    })
    expect(out.content?.[0].content?.map((i) => i.attrs?.checked)).toEqual([false, true])
    expect(out.content?.[0].content?.[1].content?.[0].content?.[0].text).toBe('Feito')
  })

  it('HTML inline: marcas aninhadas, quebra de linha e entidades viram texto legível', () => {
    const out = editorJsToProseMirror({
      blocks: [
        {
          type: 'paragraph',
          data: {
            text: '<i>a <u>b</u></i><br><s>c</s> <code>x&lt;y</code> &quot;R&amp;D&quot;&nbsp;&#39;ok&#x27; <a>sem link</a>'
          }
        }
      ]
    })
    expect(out.content?.[0].content).toEqual([
      { type: 'text', text: 'a ', marks: [{ type: 'italic' }] },
      { type: 'text', text: 'b', marks: [{ type: 'italic' }, { type: 'underline' }] },
      { type: 'hardBreak' },
      { type: 'text', text: 'c', marks: [{ type: 'strike' }] },
      { type: 'text', text: ' ' },
      { type: 'text', text: 'x<y', marks: [{ type: 'code' }] },
      { type: 'text', text: ' "R&D" \'ok\' ' },
      { type: 'text', text: 'sem link' }
    ])
  })

  it('título sem nível vira H2 e nível abaixo de 1 vira H1', () => {
    const out = editorJsToProseMirror({
      blocks: [
        { type: 'header', data: { text: 'Sem nível' } },
        { type: 'header', data: { text: 'Zero', level: 0 } }
      ]
    })
    expect(out.content?.map((n) => n.attrs?.level)).toEqual([2, 1])
  })
})
