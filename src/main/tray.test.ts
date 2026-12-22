import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

interface MenuItem {
  label?: string
  type?: string
  click?: () => void
}

class FakeTray extends EventEmitter {
  static created: FakeTray[] = []
  destroyed = false
  tooltip = ''
  menu: MenuItem[] = []
  constructor(readonly icon: string) {
    super()
    FakeTray.created.push(this)
  }
  setToolTip(text: string): void {
    this.tooltip = text
  }
  setContextMenu(menu: MenuItem[]): void {
    this.menu = menu
  }
  isDestroyed(): boolean {
    return this.destroyed
  }
  destroy(): void {
    this.destroyed = true
  }
}

vi.mock('electron', () => ({
  Tray: FakeTray,
  Menu: { buildFromTemplate: (items: MenuItem[]) => items },
  nativeImage: { createFromPath: (path: string) => `img:${path}` }
}))
vi.mock('../../resources/32.png?asset', () => ({ default: '/res/32.png' }))

const { createTray, destroyTray } = await import('./tray')

const actions = { showMainWindow: vi.fn(), openQuickCapture: vi.fn(), quit: vi.fn() }
const click = (tray: FakeTray, label: string): void =>
  tray.menu.find((item) => item.label === label)!.click!()

beforeEach(() => {
  destroyTray()
  FakeTray.created = []
  vi.clearAllMocks()
})

describe('bandeja', () => {
  it('mostra Pamis com o menu Abrir, Captura rápida e Sair', () => {
    createTray(actions)
    const [tray] = FakeTray.created
    expect(tray.icon).toBe('img:/res/32.png')
    expect(tray.tooltip).toBe('Pamis')
    expect(tray.menu.map((item) => item.label ?? item.type)).toEqual([
      'Abrir Pamis',
      'Captura rápida',
      'separator',
      'Sair'
    ])
  })

  it('cada item chama a sua ação, e o clique no ícone abre a janela', () => {
    createTray(actions)
    const [tray] = FakeTray.created
    click(tray, 'Captura rápida')
    expect(actions.openQuickCapture).toHaveBeenCalledTimes(1)
    click(tray, 'Sair')
    expect(actions.quit).toHaveBeenCalledTimes(1)
    click(tray, 'Abrir Pamis')
    tray.emit('click')
    expect(actions.showMainWindow).toHaveBeenCalledTimes(2)
  })

  it('não cria um segundo ícone enquanto o primeiro existe', () => {
    createTray(actions)
    createTray(actions)
    expect(FakeTray.created).toHaveLength(1)
  })

  it('destroyTray remove o ícone, e o próximo createTray cria outro', () => {
    createTray(actions)
    destroyTray()
    expect(FakeTray.created[0].destroyed).toBe(true)
    createTray(actions)
    expect(FakeTray.created).toHaveLength(2)
  })
})
