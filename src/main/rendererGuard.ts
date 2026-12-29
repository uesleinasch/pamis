import { dialog, type BrowserWindow } from 'electron'
import { tellFeed } from './feedService'
import { recentReloads, rendererGaveUpNotice, shouldReloadRenderer } from './rendererRecovery'

export function guardRenderer(window: BrowserWindow, label: string): void {
  let reloads: number[] = []
  let notifyOnLoad = false
  const contents = window.webContents

  contents.on('render-process-gone', (_, details) => {
    console.error(
      `[renderer:${label}] processo encerrado (${details.reason}, código ${details.exitCode})`
    )
    const now = Date.now()
    if (window.isDestroyed()) return
    if (shouldReloadRenderer(details.reason, reloads, now)) {
      reloads = [...recentReloads(reloads, now), now]
      reload()
      return
    }
    const notice = rendererGaveUpNotice(label, details.reason)
    if (!notice) return
    tellFeed(notice)
    if (label !== 'captura') void offerReload(`${notice.title}.`)
  })

  function reload(): void {
    notifyOnLoad = true
    contents.reload()
  }

  async function offerReload(message: string): Promise<void> {
    const { response } = await dialog.showMessageBox({
      type: 'error',
      title: 'Pamis',
      message,
      detail: 'Seus dados estão salvos no banco local.',
      buttons: ['Recarregar', 'Agora não'],
      defaultId: 0,
      cancelId: 1
    })
    if (response !== 0 || window.isDestroyed()) return
    reloads = []
    reload()
  }

  contents.on('did-finish-load', () => {
    if (!notifyOnLoad) return
    notifyOnLoad = false
    contents.send('app:rendererRecovered')
  })

  window.on('unresponsive', async () => {
    console.error(`[renderer:${label}] parou de responder`)
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      title: 'Pamis',
      message: 'A janela parou de responder.',
      detail: 'Você pode esperar ou recarregar. Seus dados estão salvos no banco local.',
      buttons: ['Esperar', 'Recarregar'],
      defaultId: 0,
      cancelId: 0
    })
    if (response === 1 && !window.isDestroyed()) contents.forcefullyCrashRenderer()
  })
}
