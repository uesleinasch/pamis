import { useEffect, useState } from 'react'
import { theme } from 'antd'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import { errorFirstLine, mermaidErrorLine } from './filesView'

export interface MermaidState {
  svg: string | null
  error: { line: number | null; message: string } | null
}

type Mermaid = (typeof import('mermaid'))['default']

let loading: Promise<Mermaid> | null = null
let renderSeq = 0

function loadMermaid(): Promise<Mermaid> {
  loading ??= import('mermaid').then((m) => m.default)
  return loading
}

export function useMermaid(source: string, enabled: boolean): MermaidState {
  const { token } = theme.useToken()
  const { mode } = useThemeSettings()
  const [state, setState] = useState<MermaidState>({ svg: null, error: null })

  useEffect(() => {
    if (!enabled || !source.trim()) {
      setState((s) => (s.error ? { ...s, error: null } : s))
      return
    }
    let alive = true
    const timer = setTimeout(async () => {
      try {
        const mermaid = await loadMermaid()
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
          theme: mode === 'dark' ? 'dark' : 'neutral',
          fontFamily: token.fontFamily
        })
        await mermaid.parse(source)
        const { svg } = await mermaid.render(`ct-mermaid-${++renderSeq}`, source)
        if (alive) setState({ svg, error: null })
      } catch (error) {
        if (alive)
          setState((s) => ({
            svg: s.svg,
            error: { line: mermaidErrorLine(error), message: errorFirstLine(error) }
          }))
      }
    }, 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [source, enabled, mode, token.fontFamily])

  return state
}
