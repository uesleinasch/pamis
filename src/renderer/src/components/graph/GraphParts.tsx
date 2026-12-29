import type { GraphLink } from '@shared/graphView'
import { STATUS_ICONS } from '@renderer/components/chips/statusMeta'
import { STATUS_COLORS } from '@renderer/theme/semantic'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { LINK_META, NODE_META, fullName, shortName } from './graphMeta'
import type { ScreenNode } from './graphModel'

/** `detail` 0 é teclado: só aí o foco vai para o painel. */
export type GraphPick = React.MouseEvent<HTMLElement>

export function GraphIcon({ node, size }: { node: ScreenNode; size: number }): React.JSX.Element {
  const Icon =
    node.kind === 'tarefa' && node.status ? STATUS_ICONS[node.status] : NODE_META[node.kind].icon
  return <Icon size={size} strokeWidth={1.75} aria-hidden />
}

export function GraphLine({ kind }: { kind: GraphLink }): React.JSX.Element {
  const { arrow, width = 1.5, dash } = LINK_META[kind]
  return (
    <svg width={34} height={10} viewBox="0 0 34 10" aria-hidden style={{ flex: 'none' }}>
      <path
        d={arrow ? 'M1 5H27' : 'M1 5H33'}
        className={`ct-gr-edge k-${kind}`}
        strokeWidth={width}
        strokeDasharray={dash}
      />
      {arrow && <path d="M33 5L26 1.5V8.5Z" className="ct-gr-arrow" />}
    </svg>
  )
}

export function GraphRow({
  node,
  extra,
  onPick
}: {
  node: ScreenNode
  extra?: React.ReactNode
  onPick: (id: string, event: GraphPick) => void
}): React.JSX.Element {
  const { mode } = useThemeSettings()
  const color =
    node.kind === 'tarefa' && node.status ? STATUS_COLORS[node.status][mode].fg : undefined
  return (
    <button
      type="button"
      className="ct-gr-row"
      title={fullName(node)}
      onClick={(event) => onPick(node.id, event)}
    >
      <span className="ct-gr-rowico" style={{ color }}>
        <GraphIcon node={node} size={14} />
      </span>
      <span className="ct-ellipsis">
        {node.kind === 'tarefa' && <span className="ct-wf-mono">#{node.ref} </span>}
        {shortName(node)}
      </span>
      {extra}
    </button>
  )
}
