export interface PopupPlacement {
  top: number | null
  bottom: number | null
  left: number
  maxHeight: number
}

const MARGIN = 8
const GAP = 6
const MAX_HEIGHT = 360
const MIN_BELOW = 240

export function placePopup(
  anchor: { top: number; bottom: number; left: number },
  width: number,
  viewport: { width: number; height: number }
): PopupPlacement {
  const below = viewport.height - anchor.bottom - GAP - MARGIN
  const above = anchor.top - GAP - MARGIN
  const up = below < MIN_BELOW && above > below
  const left = Math.max(MARGIN, Math.min(anchor.left, viewport.width - width - MARGIN))
  return {
    top: up ? null : anchor.bottom + GAP,
    bottom: up ? viewport.height - anchor.top + GAP : null,
    left,
    maxHeight: Math.max(0, Math.min(MAX_HEIGHT, up ? above : below))
  }
}
