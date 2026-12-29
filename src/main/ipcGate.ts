import { ipcMain } from 'electron'

let closed = false

/**
 * Chamada antes de fechar o banco. Um pedido que a janela mandou antes de sair ainda pode estar na
 * fila do processo e ser atendido depois, no fim do app.exit; fechado aqui, ele é recusado em vez de
 * chegar ao banco fechado. Vale para todo handler: os módulos de IPC registram pelo ipcMain.handle.
 */
export function closeIpc(): void {
  closed = true
}

const register = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, listener) =>
  register(channel, (event, ...args) => {
    if (closed) throw new Error('A Pamis está fechando.')
    return listener(event, ...args)
  })
