import { describe, expect, it } from 'vitest'
import { launcherPath } from './launcherPath'
import { registrationCommand } from './mcpRegistration'

const MOUNT = '/tmp/.mount_pamis-n5hxrt/ticktask'

describe('launcherPath', () => {
  it('usa o arquivo .AppImage em vez do volume montado', () => {
    expect(launcherPath({ APPIMAGE: '/home/u/Apps/Pamis.AppImage' }, MOUNT)).toBe(
      '/home/u/Apps/Pamis.AppImage'
    )
  })

  it('fora do AppImage usa o executável', () => {
    expect(launcherPath({}, '/opt/TickTask App/ticktask')).toBe('/opt/TickTask App/ticktask')
    expect(launcherPath({ APPIMAGE: '' }, '/opt/TickTask App/ticktask')).toBe(
      '/opt/TickTask App/ticktask'
    )
  })

  it('o comando de registro no AppImage aponta para o arquivo', () => {
    const command = registrationCommand(
      launcherPath({ APPIMAGE: '/home/u/Apps/Pamis 3.AppImage' }, MOUNT),
      '/home/u/.config/pamis/mcp-bridge.js'
    )
    expect(command).toContain('-- "/home/u/Apps/Pamis 3.AppImage" ')
    expect(command).not.toContain('/tmp/.mount_')
  })
})
