import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'

const ROOT = join(__dirname, '..', '..')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const builder = readFileSync(join(ROOT, 'electron-builder.yml'), 'utf8')

describe('pacote Linux', () => {
  it('mantém o name ticktask, que define o executável e o ticktask.desktop', () => {
    expect(pkg.name).toBe('ticktask')
    expect(pkg.productName).toBeUndefined()
  })

  it('o deb se chama pamis e substitui o ticktask', () => {
    expect(builder).toMatch(/^ {2}packageName: pamis$/m)
    for (const field of ['replaces', 'conflicts', 'provides']) {
      expect(builder).toContain(`- --${field}=ticktask`)
    }
  })

  it('o deb declara o ALSA sem perder as dependências padrão do electron-builder', () => {
    const depends = builder.match(/^ {2}depends:\n((?: {4}- .+\n)+)/m)?.[1]
    const list = depends
      ?.split('\n')
      .filter(Boolean)
      .map((line) => line.replace(/^ {4}- /, ''))
    expect(list).toEqual([
      'libgtk-3-0',
      'libnotify4',
      'libnss3',
      'libxss1',
      'libxtst6',
      'xdg-utils',
      'libatspi2.0-0',
      'libuuid1',
      'libsecret-1-0',
      'libasound2t64 | libasound2'
    ])
  })

  it('o perfil AppArmor não usa o nome que o postrm do ticktask apaga no purge', () => {
    for (const script of ['after-install.sh', 'after-remove.sh']) {
      const text = readFileSync(join(ROOT, 'build', 'linux', script), 'utf8')
      expect(text).toContain('/etc/apparmor.d/pamis')
      expect(text).not.toMatch(/apparmor\.d\/(\$\{executable\}|ticktask)/)
    }
  })

  it('arquivos, atalho do menu e descrição usam Pamis', () => {
    expect(builder.match(/artifactName: pamis-\$\{version\}\.\$\{ext\}/g)).toHaveLength(2)
    expect(builder).toMatch(/^ {2}desktop:\n {4}entry:\n {6}Name: Pamis$/m)
    expect(pkg.description).toMatch(/^Pamis/)
    expect(builder).toMatch(/^ {2}description: (?!.*(CrafyTask|TickTask))/m)
  })
})
