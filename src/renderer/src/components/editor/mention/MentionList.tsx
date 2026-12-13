import { useEffect, useId, useLayoutEffect, useState } from 'react'
import { Ellipsis, FileText, Folder } from 'lucide-react'
import type { MentionGroup, MentionItem, MentionType } from '@shared/mentions'
import { STATUS_LABELS } from '@shared/types'
import type { ThemeMode } from '@shared/themePreference'
import { STATUS_COLORS } from '@renderer/theme/semantic'
import { readThemeMode } from '@renderer/theme/themeSettings'
import { STATUS_ICONS } from '@renderer/components/chips/statusMeta'
import type { PopupComponentProps } from '../suggestionPopup'

const GROUP_LABEL: Record<MentionType, string> = {
  task: 'Tarefas',
  page: 'Páginas de caderno',
  project: 'Projetos',
  context: 'Contextos'
}

type Expanded = Partial<Record<MentionType, MentionItem[]>>

type Row = { kind: 'item'; item: MentionItem } | { kind: 'more'; type: MentionType; count: number }

function Highlight({ text, query }: { text: string; query: string }): React.JSX.Element {
  const q = query.trim()
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1
  if (at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <b>{text.slice(at, at + q.length)}</b>
      {text.slice(at + q.length)}
    </>
  )
}

function ItemIcon({ item, mode }: { item: MentionItem; mode: ThemeMode }): React.JSX.Element {
  if (item.type === 'task' && item.status) {
    const Icon = STATUS_ICONS[item.status]
    return (
      <span
        className="ct-mention-ic"
        style={{ color: STATUS_COLORS[item.status][mode].fg }}
        title={STATUS_LABELS[item.status]}
      >
        <Icon size={16} strokeWidth={1.75} aria-label={STATUS_LABELS[item.status]} />
      </span>
    )
  }
  if (item.type === 'context')
    return (
      <span className="ct-mention-ic" aria-hidden>
        {item.icon}
      </span>
    )
  const Icon = item.type === 'page' ? FileText : Folder
  return (
    <span
      className="ct-mention-ic"
      style={item.type === 'project' && item.color ? { color: item.color } : undefined}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden />
    </span>
  )
}

export function MentionList(
  props: PopupComponentProps<MentionGroup, MentionItem>
): React.JSX.Element | null {
  const { items: groups, query, command, editor, registerKeyHandler } = props
  // zera no render, não em efeito: a seta apertada antes do efeito seria desfeita
  const [view, setView] = useState({ groups, index: 0, expanded: {} as Expanded })
  if (view.groups !== groups) setView({ groups, index: 0, expanded: {} })
  const { index, expanded } = view.groups === groups ? view : { index: 0, expanded: {} as Expanded }
  const setIndex = (i: number): void => setView((v) => ({ ...v, index: i }))
  const listId = useId()
  const mode = readThemeMode()

  const rows: Row[] = []
  for (const g of groups) {
    const shown = expanded[g.type] ?? g.items
    for (const item of shown) rows.push({ kind: 'item', item })
    if (!expanded[g.type] && g.total > shown.length)
      rows.push({ kind: 'more', type: g.type, count: g.total - shown.length })
  }
  const active = Math.min(index, rows.length - 1)
  const optionId = (i: number): string => `${listId}-${i}`
  const hidden = !rows.length && /\s$/.test(query)

  const choose = (row: Row | undefined): void => {
    if (!row) return
    if (row.kind === 'item') return command(row.item)
    void window.api.searchMentions(query, row.type).then(([group]) => {
      if (group)
        setView((v) =>
          v.groups === groups ? { ...v, expanded: { ...v.expanded, [row.type]: group.items } } : v
        )
    })
  }

  useEffect(() => {
    const dom = editor.view.dom
    if (hidden) return
    const role = dom.getAttribute('role')
    dom.setAttribute('role', 'combobox')
    dom.setAttribute('aria-autocomplete', 'list')
    dom.setAttribute('aria-expanded', 'true')
    dom.setAttribute('aria-controls', listId)
    if (rows.length) dom.setAttribute('aria-activedescendant', optionId(active))
    else dom.removeAttribute('aria-activedescendant')
    return () => {
      if (role) dom.setAttribute('role', role)
      else dom.removeAttribute('role')
      dom.removeAttribute('aria-autocomplete')
      dom.removeAttribute('aria-expanded')
      dom.removeAttribute('aria-controls')
      dom.removeAttribute('aria-activedescendant')
    }
  })

  // layout effect: duas setas seguidas precisam ler o índice já atualizado
  useLayoutEffect(() => {
    registerKeyHandler((e) => {
      if (!rows.length) return false
      if (e.key === 'ArrowDown') {
        setIndex((active + 1) % rows.length)
        return true
      }
      if (e.key === 'ArrowUp') {
        setIndex((active - 1 + rows.length) % rows.length)
        return true
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        choose(rows[active])
        return true
      }
      return false
    })
  })

  if (hidden) return null

  let rowIndex = -1
  const renderRow = (row: Row): React.JSX.Element => {
    rowIndex += 1
    const i = rowIndex
    const on = i === active
    const common = {
      id: optionId(i),
      role: 'option',
      'aria-selected': on,
      tabIndex: -1,
      ref: on
        ? (el: HTMLButtonElement | null) => el?.scrollIntoView({ block: 'nearest' })
        : undefined,
      onMouseEnter: () => setIndex(i),
      onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
      onClick: () => choose(row)
    }
    if (row.kind === 'more')
      return (
        <button
          key={`more-${row.type}`}
          {...common}
          className={on ? 'ct-mention-row more active' : 'ct-mention-row more'}
        >
          <span className="ct-mention-ic">
            <Ellipsis size={16} strokeWidth={1.75} aria-hidden />
          </span>
          Mais {row.count} {row.count === 1 ? 'resultado' : 'resultados'}
        </button>
      )
    const { item } = row
    return (
      <button
        key={`${item.type}-${item.id}`}
        {...common}
        className={on ? 'ct-mention-row active' : 'ct-mention-row'}
      >
        <ItemIcon item={item} mode={mode} />
        <span className="ct-mention-txt">
          <span className="ct-mention-title">
            <Highlight text={item.label} query={query} />
          </span>
          {item.origin && (
            <span className="ct-mention-origin">
              {item.type === 'task' && item.color && (
                <span className="ct-mention-dot" style={{ background: item.color }} />
              )}
              <span>{item.origin}</span>
            </span>
          )}
        </span>
      </button>
    )
  }

  return (
    <div className="ct-popup ct-mention-pop">
      <div
        className="ct-mention-list"
        id={listId}
        role="listbox"
        aria-label="Mencionar tarefa, página, projeto ou contexto"
      >
        {groups.length ? (
          groups.map((g) => (
            <div key={g.type} role="group" aria-labelledby={`${listId}-${g.type}`}>
              <div className="ct-mention-group" id={`${listId}-${g.type}`}>
                {GROUP_LABEL[g.type]}
              </div>
              {rows
                .filter((r) => (r.kind === 'item' ? r.item.type : r.type) === g.type)
                .map(renderRow)}
            </div>
          ))
        ) : (
          <div className="ct-mention-empty">Nada encontrado para “{query.trim()}”</div>
        )}
      </div>
      <div className="ct-mention-foot">
        <span>
          <kbd>↑↓</kbd> navega
        </span>
        <span>
          <kbd>Enter</kbd> insere
        </span>
        <span>
          <kbd>Esc</kbd> fecha
        </span>
      </div>
    </div>
  )
}
