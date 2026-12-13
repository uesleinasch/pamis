import { describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'

async function loadEffects(): Promise<typeof import('./effects')> {
  vi.resetModules()
  return import('./effects')
}

describe('efeitos de escrita (MCP)', () => {
  it('não lança e avisa quando registerWriteEffects ainda não foi chamado', async () => {
    const { afterTaskWrite, broadcastRefresh } = await loadEffects()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    expect(() => broadcastRefresh()).not.toThrow()
    expect(() => afterTaskWrite(7)).not.toThrow()

    expect(warnSpy).toHaveBeenCalledTimes(2)
    for (const call of warnSpy.mock.calls) {
      expect(String(call[0])).toContain('registerWriteEffects')
    }

    warnSpy.mockRestore()
  })

  it('antes do boot, o que só acompanha a escrita avisa e o que precisa do app recusa', async () => {
    const effects = await loadEffects()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    effects.recordOperation(7, 'Notas substituídas')
    effects.afterTagChange([7])
    effects.afterCalendarChange([7])
    expect(warnSpy).toHaveBeenCalledTimes(3)
    expect(await effects.renderDrawing({} as never)).toEqual({
      ok: false,
      error: 'A Pamis ainda está iniciando.'
    })
    for (const call of [
      () => effects.startTaskTimer(7),
      () => effects.deleteProjectWithEffects(3),
      () => effects.navigateApp('/task/7'),
      () => effects.publishFeed({} as never)
    ]) {
      expect(call).toThrow('A Pamis ainda está iniciando')
    }

    warnSpy.mockRestore()
  })

  it('afterTaskWrite dispara autoSync e o refresh, nessa ordem, sem esperar o autoSync', async () => {
    const { registerWriteEffects, afterTaskWrite } = await loadEffects()
    const calls: string[] = []
    const send = vi.fn(() => {
      calls.push('refresh')
    })
    const window = { isDestroyed: () => false, webContents: { send } } as unknown as BrowserWindow
    const autoSync = vi.fn((id: number) => {
      calls.push(`autoSync:${id}`)
      return Promise.reject(new Error('falha simulada em autoSync')).catch(() => undefined)
    })

    registerWriteEffects({ getMainWindow: () => window, autoSync })
    afterTaskWrite(42)

    expect(autoSync).toHaveBeenCalledWith(42)
    expect(send).toHaveBeenCalledWith('tasks:refresh')
    expect(calls).toEqual(['autoSync:42', 'refresh'])
  })

  it('não envia refresh quando a janela principal está destruída ou ausente', async () => {
    const { registerWriteEffects, broadcastRefresh } = await loadEffects()
    const send = vi.fn()
    const destroyedWindow = {
      isDestroyed: () => true,
      webContents: { send }
    } as unknown as BrowserWindow

    registerWriteEffects({ getMainWindow: () => destroyedWindow, autoSync: vi.fn() })
    broadcastRefresh()
    expect(send).not.toHaveBeenCalled()

    registerWriteEffects({ getMainWindow: () => null, autoSync: vi.fn() })
    expect(() => broadcastRefresh()).not.toThrow()
    expect(send).not.toHaveBeenCalled()
  })

  it('afterCalendarChange repassa as tasks únicas ao sync da agenda e ignora lista vazia', async () => {
    const { registerWriteEffects, afterCalendarChange } = await loadEffects()
    const syncCalendar = vi.fn()
    registerWriteEffects({
      getMainWindow: () => null,
      autoSync: vi.fn(),
      syncTagChange: vi.fn(),
      syncCalendar
    })

    afterCalendarChange([])
    expect(syncCalendar).not.toHaveBeenCalled()

    afterCalendarChange([3, 5, 3])
    expect(syncCalendar).toHaveBeenCalledWith([3, 5])
  })

  it('recordOperation grava no histórico e engole a falha', async () => {
    const { registerWriteEffects, recordOperation } = await loadEffects()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const recordHistory = vi.fn()
    registerWriteEffects({ recordHistory } as never)

    recordOperation(7, 'Alterado: prazo')
    recordOperation(7, null)
    expect(recordHistory).toHaveBeenCalledTimes(1)
    expect(recordHistory).toHaveBeenCalledWith(7, 'Alterado: prazo')

    recordHistory.mockImplementation(() => {
      throw new Error('banco fechado')
    })
    expect(() => recordOperation(7, 'Notas substituídas')).not.toThrow()
    expect(warnSpy).toHaveBeenCalledTimes(1)
    warnSpy.mockRestore()
  })
})
