export function MermaidDiagram({ svg, label }: { svg: string; label: string }): React.JSX.Element {
  return (
    <div
      className="ct-files-diagram"
      role="img"
      aria-label={label}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}
