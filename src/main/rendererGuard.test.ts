import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const showMessageBox = vi.fn()
const tellFeed = vi.fn()

vi.mock('electron', () => ({ dialog: { showMessageBox } }))
vi.mock('./feedService', () => ({ tellFeed }))

const { guardRenderer } = await import('./rendererGuard')

class FakeContents extends EventEmitter {
  reload = vi.fn()
  send = vi.fn()
  forcefullyCrashRenderer = vi.fn()
}

class FakeWindow extends EventEmitter {
  webContents = new FakeContents()
  destroyed = false
  isDestroyed = (): boolean => this.destroyed
}

function guarded(label = 'principal'): FakeWindow {
  const window = new FakeWindow()
  guardRenderer(window as never, label)
  return window
}

const crash = (window: FakeWindow, reason = 'crashed'): boolean =>
  window.webContents.emit('render-process-gone', {}, { reason, exitCode: 139 })
const settle = (): Promise<void> => new Promise((done) => setImmediate(done))

beforeEach(() => {
  vi.useRealTimers()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  showMessageBox.mockReset().mockResolvedValue({ response: 1 })
  tellFeed.mockReset()
})

describe('guardRenderer', () => {
  it('recarrega a janela que caiu e avisa o renderer quando ela volta', () => {
    const window = guarded()
    crash(window)
    expect(window.webContents.reload).toHaveBeenCalledTimes(1)
    expect(tellFeed).not.toHaveBeenCalled()

    window.webContents.emit('did-finish-load')
    expect(window.webContents.send).toHaveBeenCalledWith('app:rendererRecovered')
    window.webContents.emit('did-finish-load')
    expect(window.webContents.send).toHaveBeenCalledTimes(1)
  })

  it('carga normal da janela não manda o aviso de recuperação', () => {
    const window = guarded()
    window.webContents.emit('did-finish-load')
    expect(window.webContents.send).not.toHaveBeenCalled()
  })

  it('a quarta queda em menos de um minuto vai ao Feed e oferece recarregar', async () => {
    vi.useFakeTimers({ now: 0, toFake: ['Date'] })
    const window = guarded()
    for (let i = 0; i < 3; i++) {
      crash(window)
      vi.setSystemTime(10_000 * (i + 1))
    }
    expect(window.webContents.reload).toHaveBeenCalledTimes(3)

    showMessageBox.mockResolvedValue({ response: 0 })
    crash(window)
    expect(tellFeed).toHaveBeenCalledWith(
      expect.objectContaining({ origin: 'sistema', tone: 'erro' })
    )
    expect(tellFeed.mock.calls[0][0].title).toBe('A janela principal parou e não foi recarregada')
    expect(showMessageBox.mock.calls[0][0]).toMatchObject({
      message: 'A janela principal parou e não foi recarregada.',
      buttons: ['Recarregar', 'Agora não']
    })
    await settle()
    expect(window.webContents.reload).toHaveBeenCalledTimes(4)

    // Recarregar pela caixa zera a contagem: a próxima queda volta a recarregar sozinha.
    crash(window)
    expect(window.webContents.reload).toHaveBeenCalledTimes(5)
    expect(tellFeed).toHaveBeenCalledTimes(1)
  })

  it('depois de um minuto as quedas antigas não contam', () => {
    vi.useFakeTimers({ now: 0, toFake: ['Date'] })
    const window = guarded()
    for (let i = 0; i < 3; i++) crash(window)
    vi.setSystemTime(60_000)
    crash(window)
    expect(window.webContents.reload).toHaveBeenCalledTimes(4)
    expect(tellFeed).not.toHaveBeenCalled()
  })

  it('"Agora não" deixa a janela parada', async () => {
    const window = guarded()
    crash(window, 'launch-failed')
    await settle()
    expect(showMessageBox).toHaveBeenCalledTimes(1)
    expect(window.webContents.reload).not.toHaveBeenCalled()
  })

  it('motivo que não se resolve recarregando vai direto ao Feed, sem recarregar sozinho', () => {
    const window = guarded('float')
    crash(window, 'integrity-failure')
    expect(window.webContents.reload).not.toHaveBeenCalled()
    expect(tellFeed.mock.calls[0][0]).toMatchObject({
      title: 'A janela do timer flutuante parou e não foi recarregada'
    })
    expect(tellFeed.mock.calls[0][0].body).toContain('integrity-failure')
  })

  it('a captura rápida avisa no Feed sem abrir a caixa', () => {
    const window = guarded('captura')
    crash(window, 'launch-failed')
    expect(tellFeed).toHaveBeenCalledTimes(1)
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('saída limpa do renderer não recarrega nem avisa', () => {
    const window = guarded()
    crash(window, 'clean-exit')
    expect(window.webContents.reload).not.toHaveBeenCalled()
    expect(tellFeed).not.toHaveBeenCalled()
    expect(showMessageBox).not.toHaveBeenCalled()
  })

  it('janela já destruída não é recarregada', () => {
    const window = guarded()
    window.destroyed = true
    crash(window)
    expect(window.webContents.reload).not.toHaveBeenCalled()
    expect(tellFeed).not.toHaveBeenCalled()
  })

  it('janela travada: "Recarregar" derruba o renderer, que o guarda então recarrega', async () => {
    const window = guarded()
    showMessageBox.mockResolvedValue({ response: 1 })
    window.emit('unresponsive')
    await settle()
    expect(showMessageBox.mock.calls[0][0]).toBe(window)
    expect(showMessageBox.mock.calls[0][1].buttons).toEqual(['Esperar', 'Recarregar'])
    expect(window.webContents.forcefullyCrashRenderer).toHaveBeenCalledTimes(1)
  })

  it('janela travada: "Esperar" não mexe nela', async () => {
    const window = guarded()
    showMessageBox.mockResolvedValue({ response: 0 })
    window.emit('unresponsive')
    await settle()
    expect(window.webContents.forcefullyCrashRenderer).not.toHaveBeenCalled()
  })
})
