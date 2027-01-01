import { beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  showMessageBox: vi.fn(),
  openPath: vi.fn(),
  exit: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/dados', exit: h.exit },
  dialog: { showMessageBox: h.showMessageBox },
  shell: { openPath: h.openPath }
}))
vi.mock('./backup', () => ({}))
vi.mock('./database', () => ({ closeDatabase: vi.fn() }))
vi.mock('./feedService', () => ({ showSystemNotification: vi.fn() }))

import { recoverFromDatabaseFailure } from './databaseFailure'

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

it('Abrir pasta de dados volta ao diálogo mesmo com o openPath sem resposta', async () => {
  h.openPath.mockReturnValue(new Promise(() => undefined))
  h.showMessageBox.mockResolvedValueOnce({ response: 1 }).mockResolvedValueOnce({ response: 2 })

  await recoverFromDatabaseFailure(new Error('file is not a database'), {
    background: false,
    relaunch: vi.fn()
  })

  expect(h.openPath.mock.calls).toEqual([['/dados']])
  expect(h.showMessageBox).toHaveBeenCalledTimes(2)
  expect(h.exit).toHaveBeenCalledWith(1)
})
