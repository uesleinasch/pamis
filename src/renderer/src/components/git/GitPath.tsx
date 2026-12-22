import { splitPath } from './gitView'

export function GitPath({ path, strong }: { path: string; strong?: boolean }): React.JSX.Element {
  const [dir, name] = splitPath(path)
  return (
    <span className="ct-git-path" title={path}>
      <span className="ct-git-name" style={strong ? { fontWeight: 500 } : undefined}>
        {name}
      </span>
      {dir && <span className="ct-git-dir">{dir}</span>}
    </span>
  )
}
