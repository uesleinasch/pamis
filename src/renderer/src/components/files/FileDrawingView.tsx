import { useRef, useState } from 'react'
import { Button, Tooltip } from 'antd'
import { Excalidraw } from '@excalidraw/excalidraw'
import type { ExcalidrawImperativeAPI, NormalizedZoomValue } from '@excalidraw/excalidraw/types'
import { Minus, Plus } from 'lucide-react'
import { isSafeHttpUrl } from '@shared/externalUrl'
import { ensureExcalidrawAssetPath } from '@renderer/components/editor/drawingAssetPath'
import { useThemeSettings } from '@renderer/theme/themeSettings'
import type { DrawingFile } from './filesView'
import '@excalidraw/excalidraw/index.css'

ensureExcalidrawAssetPath()

const ICON = { size: 16, strokeWidth: 1.75, 'aria-hidden': true } as const
const MIN_ZOOM = 0.1
const MAX_ZOOM = 30

// Atalhos do Excalidraw que valem mesmo na visualização: ajuda, exportar imagem e salvar uma cópia.
function opensDialog(event: React.KeyboardEvent): boolean {
  if (event.key === '?') return true
  return (event.ctrlKey || event.metaKey) && event.shiftKey && /^[es]$/i.test(event.key)
}

function fit(api: ExcalidrawImperativeAPI): void {
  api.scrollToContent(undefined, { fitToContent: true })
}

export function FileDrawingView({
  drawing,
  name
}: {
  drawing: DrawingFile
  name: string
}): React.JSX.Element {
  const { mode } = useThemeSettings()
  const api = useRef<ExcalidrawImperativeAPI | null>(null)
  const [zoom, setZoom] = useState(1)

  const zoomBy = (factor: number): void => {
    if (!api.current) return
    const state = api.current.getAppState()
    const from = state.zoom.value
    const to = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, from * factor))
    const shift = 1 / to - 1 / from
    api.current.updateScene({
      appState: {
        zoom: { value: to as NormalizedZoomValue },
        scrollX: state.scrollX + (state.width / 2) * shift,
        scrollY: state.scrollY + (state.height / 2) * shift
      }
    })
  }

  return (
    <div
      className="ct-files-drawing"
      role="region"
      aria-label={`Desenho de ${name}, só leitura`}
      onContextMenuCapture={(event) => {
        event.preventDefault()
        event.stopPropagation()
      }}
      onKeyDownCapture={(event) => {
        if (opensDialog(event)) event.stopPropagation()
      }}
    >
      <Excalidraw
        excalidrawAPI={(next) => {
          api.current = next
          // O primeiro onChange só vem depois de o desenho carregar; antes não há o que enquadrar.
          const off = next.onChange(() => {
            off()
            fit(next)
          })
        }}
        initialData={drawing as never}
        onScrollChange={(_x, _y, next) => setZoom(next.value)}
        onLinkOpen={(element, event) => {
          event.preventDefault()
          if (element.link && isSafeHttpUrl(element.link))
            void window.api.appOpenExternal(element.link)
        }}
        validateEmbeddable={false}
        UIOptions={{ canvasActions: { loadScene: false } }}
        viewModeEnabled
        langCode="pt-BR"
        theme={mode}
      />
      <div className="ct-files-zoom">
        <Tooltip title="Afastar">
          <Button
            type="text"
            size="small"
            aria-label="Afastar"
            icon={<Minus {...ICON} />}
            onClick={() => zoomBy(0.8)}
          />
        </Tooltip>
        <Tooltip title="Voltar ao começo">
          <Button
            type="text"
            size="small"
            aria-label={`Voltar ao começo, ${Math.round(zoom * 100)}%`}
            onClick={() => api.current && fit(api.current)}
          >
            {Math.round(zoom * 100)}%
          </Button>
        </Tooltip>
        <Tooltip title="Aproximar">
          <Button
            type="text"
            size="small"
            aria-label="Aproximar"
            icon={<Plus {...ICON} />}
            onClick={() => zoomBy(1.25)}
          />
        </Tooltip>
      </div>
    </div>
  )
}
