import { describe, expect, it } from 'vitest'
import { placePopup } from './popupPlacement'

const viewport = { width: 1280, height: 800 }

describe('placePopup', () => {
  it('abre abaixo do cursor quando há espaço', () => {
    expect(placePopup({ top: 100, bottom: 120, left: 200 }, 360, viewport)).toEqual({
      top: 126,
      bottom: null,
      left: 200,
      maxHeight: 360
    })
  })

  it('vira para cima perto do fim da janela e limita a altura ao espaço de cima', () => {
    const p = placePopup({ top: 700, bottom: 720, left: 200 }, 360, viewport)
    expect(p).toMatchObject({ top: null, bottom: 106, maxHeight: 360 })
    expect(placePopup({ top: 300, bottom: 620, left: 0 }, 360, viewport).maxHeight).toBe(286)
  })

  it('fica abaixo quando embaixo há mais espaço que em cima, mesmo pouco', () => {
    const p = placePopup({ top: 150, bottom: 600, left: 0 }, 360, viewport)
    expect(p.top).toBe(606)
    expect(p.maxHeight).toBe(186)
  })

  it('encosta a 8px das bordas laterais', () => {
    expect(placePopup({ top: 0, bottom: 20, left: 1100 }, 360, viewport).left).toBe(912)
    expect(placePopup({ top: 0, bottom: 20, left: -30 }, 360, viewport).left).toBe(8)
  })
})
