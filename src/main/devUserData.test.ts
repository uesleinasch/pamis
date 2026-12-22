import path from 'path'
import { describe, expect, it } from 'vitest'
import { resolveUserDataOverride } from './devUserData'

const appData = path.join('/home', 'u', '.config')
const legacyDb = path.join(appData, 'ticktask', 'ticktask.db')
const none = (): boolean => false
const legacyInstall = (file: string): boolean => file === legacyDb

describe('resolveUserDataOverride', () => {
  it('dev usa uma pasta própria, mesmo com a instalação antiga presente', () => {
    expect(
      resolveUserDataOverride({ isPackaged: false, env: {}, appData, exists: legacyInstall })
    ).toBe(path.join(appData, 'ticktask-dev'))
  })

  it('app empacotado com o banco na pasta antiga continua nela', () => {
    expect(
      resolveUserDataOverride({ isPackaged: true, env: {}, appData, exists: legacyInstall })
    ).toBe(path.join(appData, 'ticktask'))
  })

  it('app empacotado sem a pasta antiga usa a pamis', () => {
    expect(resolveUserDataOverride({ isPackaged: true, env: {}, appData, exists: none })).toBe(
      path.join(appData, 'pamis')
    )
  })

  it('pasta antiga sem o banco não conta', () => {
    const exists = (file: string): boolean => file === path.join(appData, 'ticktask')
    expect(resolveUserDataOverride({ isPackaged: true, env: {}, appData, exists })).toBe(
      path.join(appData, 'pamis')
    )
  })

  it('TICKTASK_USER_DATA vence nos dois casos; vazio é ignorado', () => {
    const env = { TICKTASK_USER_DATA: ' /tmp/tt ' }
    for (const isPackaged of [true, false]) {
      expect(resolveUserDataOverride({ isPackaged, env, appData, exists: legacyInstall })).toBe(
        path.resolve('/tmp/tt')
      )
    }
    expect(
      resolveUserDataOverride({
        isPackaged: true,
        env: { TICKTASK_USER_DATA: '  ' },
        appData,
        exists: none
      })
    ).toBe(path.join(appData, 'pamis'))
  })
})
