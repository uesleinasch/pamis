import { execFileSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  truncateSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import electronPath from 'electron'
import { ROOT, setupPamis, until, type Json, type Pamis } from './app'
import { saveCoverage } from './coverage'
import {
  appPids,
  confirmed,
  createTask,
  killApp,
  rawTool,
  rect,
  type PreloadApi
} from './mcp-extra'

/** Lê um banco fora do userData (ex.: o de pre-restore) com o better-sqlite3 do app. */
function query(dbFile: string, statement: string): Json[] {
  const out = execFileSync(
    electronPath as unknown as string,
    [
      '-e',
      'const db = require("better-sqlite3")(process.argv[1], { readonly: true }); process.stdout.write(JSON.stringify(db.prepare(process.argv[2]).all())); db.close()',
      dbFile,
      statement
    ],
    { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }
  )
  return JSON.parse(out.toString())
}

const taskNamed = async (pamis: Pamis, name: string): Promise<Json | undefined> =>
  ((await pamis.mcp('search_tasks', { search: name })).tasks as Json[]).find((t) => t.name === name)

async function openBackupSettings(pamis: Pamis): Promise<void> {
  await pamis.page.keyboard.press('Escape')
  await pamis.goto('/settings?section=backup', 'Configurações')
  await expect(pamis.page.getByText('Pasta de backup', { exact: true })).toBeVisible()
}

test.describe('restauração pela tela', () => {
  const pamis = setupPamis()

  test('E2E-BKP-02 restaurar pelo app volta ao snapshot, guarda o estado atual em pre-restore e reinicia', async () => {
    const { page } = pamis
    const folder = join(pamis.dir, 'backups')
    mkdirSync(folder, { recursive: true })

    const a = await createTask(pamis, 'Declarar imposto de renda')
    await pamis.mcp('write_notes', { task_id: a, markdown: 'Recibos na pasta azul' })
    await pamis.mcp('write_drawing', { task_id: a, elements: [rect('Recibos')] })
    const b = await createTask(pamis, 'Renovar CNH')

    await openBackupSettings(pamis)
    await pamis.stubOpenDialog([folder])
    await page.getByRole('button', { name: 'Escolher pasta' }).click()
    await expect(page.getByText(folder, { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Fazer backup agora' }).click()
    await expect(page.getByText(/Backup criado/)).toBeVisible()
    await expect(page.getByRole('button', { name: 'Restaurar', exact: true })).toHaveCount(1)

    await confirmed(pamis, 'delete_tasks', { ids: [a] })
    await pamis.mcp('update_task', { id: b, name: 'Renovar CNH (agendado)' })
    await createTask(pamis, 'Trocar pneus')

    await page.getByRole('button', { name: 'Restaurar', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Restaurar este backup?' })
    await expect(dialog).toBeVisible()
    const exited = pamis.app.waitForEvent('close')
    await saveCoverage(page)
    try {
      await dialog.getByRole('button', { name: 'Restaurar e reiniciar' }).click()
      await exited
      await until('o MCP do app relançado', () => pamis.mcp('list_workflows', {}))

      const restored = await taskNamed(pamis, 'Declarar imposto de renda')
      expect(restored).toBeDefined()
      expect((await pamis.mcp('read_notes', { task_id: restored!.id })).markdown).toContain(
        'Recibos na pasta azul'
      )
      expect((await rawTool(pamis, 'read_drawing', { task_id: restored!.id })).image).toBe(true)
      expect(await taskNamed(pamis, 'Renovar CNH')).toBeDefined()
      expect(await taskNamed(pamis, 'Renovar CNH (agendado)')).toBeUndefined()
      expect(await taskNamed(pamis, 'Trocar pneus')).toBeUndefined()

      const safety = readdirSync(pamis.userData).filter((n) => n.startsWith('pre-restore-'))
      expect(safety).toHaveLength(1)
      const names = query(
        join(pamis.userData, safety[0], 'ticktask.db'),
        'SELECT name FROM tasks'
      ).map((r) => r.name)
      expect(names).toContain('Trocar pneus')
      expect(names).not.toContain('Declarar imposto de renda')
      expect(appPids(pamis.userData)).toHaveLength(1)
    } finally {
      await killApp(pamis.userData)
      await pamis.start()
    }
  })
})

test.describe('snapshot estragado', () => {
  const folder = { path: '' }
  const pamis = setupPamis({
    beforeStart: (dir) => {
      folder.path = join(dir, 'backups')
      mkdirSync(folder.path, { recursive: true })
      writeFileSync(
        join(dir, 'user-data', 'backup-config.json'),
        JSON.stringify({ folder: folder.path, autoSnapshots: [] })
      )
    }
  })
  const snapshot = { path: '' }

  test.beforeAll(async () => {
    const id = await createTask(pamis, 'Print do contrato')
    await pamis.mcp('write_drawing', { task_id: id, elements: [rect('Contrato')] })
    const png = [...readFileSync(join(pamis.userData, 'drawings', `${id}.png`))]
    await pamis.page.evaluate(
      ([taskId, bytes]) =>
        (window as unknown as { api: PreloadApi }).api.saveNoteImage(
          { kind: 'task', id: taskId as number },
          new Uint8Array(bytes as number[]),
          'contrato.png',
          'image/png'
        ),
      [id, png] as const
    )
    const made = (await pamis.mcp('integrations', { action: 'backup' })).backup.path as string
    // Fora da pasta de backup, para o backup feito no mesmo segundo não colidir com o nome dele.
    snapshot.path = join(pamis.dir, 'snapshot-bom')
    renameSync(made, snapshot.path)
  })

  /** Copia o snapshot bom, estraga a cópia e tenta restaurá-la por "Restaurar de outra pasta…". */
  /**
   * Copia o snapshot bom, estraga a cópia e tenta restaurá-la por "Restaurar de outra pasta…".
   * Devolve quantos textos da tela casam com `mentions` antes da tentativa: a tela já cita
   * desenhos e imagens na descrição, então o aviso é o texto que aparece a mais.
   */
  async function tryRestore(
    name: string,
    spoil: (dir: string) => void,
    mentions: RegExp
  ): Promise<number> {
    const copy = join(pamis.dir, 'estragados', name)
    rmSync(copy, { recursive: true, force: true })
    cpSync(snapshot.path, copy, { recursive: true })
    spoil(copy)
    await openBackupSettings(pamis)
    const before = await pamis.page.getByText(mentions).count()
    await pamis.stubOpenDialog([copy])
    await pamis.page.getByRole('button', { name: 'Restaurar de outra pasta…' }).click()
    return before
  }

  async function stillIntact(): Promise<void> {
    expect(readdirSync(pamis.userData).filter((n) => n.startsWith('pre-restore-'))).toEqual([])
    expect(await taskNamed(pamis, 'Print do contrato')).toBeDefined()
  }

  test('E2E-BKP-06 banco truncado é recusado antes de mexer nos dados; o backup seguinte funciona', async () => {
    const malformed = /malformed|not a database|não é um backup/i
    const before = await tryRestore(
      'banco-truncado',
      (dir) => truncateSync(join(dir, 'ticktask.db'), 4096),
      malformed
    )
    await expect(pamis.page.getByText(malformed)).toHaveCount(before + 1)
    await expect(pamis.page.getByRole('dialog', { name: 'Restaurar este backup?' })).toBeHidden()
    await stillIntact()
    expect((await pamis.mcp('integrations', { action: 'backup' })).backup.path).toBeTruthy()
  })

  test('E2E-BKP-06 [CORE-10] snapshot sem a pasta de desenhos é recusado dizendo o que falta', async () => {
    const mentions = /drawings|desenho/i
    const before = await tryRestore(
      'sem-desenhos',
      (dir) => rmSync(join(dir, 'drawings'), { recursive: true }),
      mentions
    )
    await expect(pamis.page.getByText(mentions)).toHaveCount(before + 1)
    await expect(pamis.page.getByRole('dialog', { name: 'Restaurar este backup?' })).toBeHidden()
    await stillIntact()
  })

  test('E2E-BKP-06 snapshot sem MANIFEST pergunta antes e só restaura se o usuário confirmar', async () => {
    await tryRestore('sem-manifest', (dir) => rmSync(join(dir, 'MANIFEST.txt')), /MANIFEST/)
    const dialog = pamis.page.getByRole('dialog', {
      name: 'Este backup não tem verificação de integridade. Restaurar mesmo assim?'
    })
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Restaurar mesmo assim' })).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
    await stillIntact()
  })

  test('E2E-BKP-06 [CORE-10] imagem das notas adulterada é recusada pelo MANIFEST', async () => {
    const mentions = /notes-assets|imagem|imagens|MANIFEST/i
    const before = await tryRestore(
      'imagem-adulterada',
      (dir) => {
        const assets = join(dir, 'notes-assets')
        const file = readdirSync(assets, { recursive: true })
          .map((f) => join(assets, String(f)))
          .find((f) => f.endsWith('.png'))
        if (!file) throw new Error('o snapshot não tem a imagem das notas')
        const bytes = readFileSync(file)
        bytes[bytes.length - 1] ^= 0xff
        writeFileSync(file, bytes)
      },
      mentions
    )
    await expect(pamis.page.getByText(mentions)).toHaveCount(before + 1)
    await expect(pamis.page.getByRole('dialog', { name: 'Restaurar este backup?' })).toBeHidden()
    await stillIntact()
  })
})
