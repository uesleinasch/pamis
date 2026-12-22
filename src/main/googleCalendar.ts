import { app, safeStorage, shell } from 'electron'
import { readJsonConfig, writeJsonAtomic } from './jsonConfigFile'
import http from 'node:http'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { GcalStatus, GoogleClientMode, GooglePermission, Task } from '@shared/types'
import { getTask, getTimeBlocksForTask, listGcalSyncedTaskIds } from './database'
import { CALENDAR_NAME, buildDesiredEvents, type GcalTaskInput } from './gcalPlan'
import { createKeyedQueue } from './gcalSyncQueue'
import { createCalendarApi, reconcileTaskEvents } from './googleCalendarApi'
import {
  NO_BUILTIN_CLIENT_MESSAGE,
  NO_CUSTOM_CLIENT_MESSAGE,
  authScopes,
  clientMode,
  emailFromIdToken,
  grantedPermissions,
  resolveClient
} from './googleAccount'
import { BUILTIN_GOOGLE_CLIENT } from './googleBuiltinClient'
import {
  GoogleAuthRevokedError,
  buildAuthUrl,
  createPkcePair,
  exchangeCode,
  refreshAccessToken,
  revokeToken
} from './googleOAuth'
import { e2eFetch } from './e2eOverride'

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000

interface StoredConfig {
  mode?: GoogleClientMode
  scopes?: string[]
  email?: string
  clientId?: string
  clientSecret?: string
  refreshToken?: string
  tokenEncrypted?: boolean
  calendarId?: string
  calendarNamed?: string
  autoSync?: boolean
  pendingDeletes?: number[]
}

const configPath = (): string => path.join(app.getPath('userData'), 'gcal-config.json')

let accessToken: { token: string; expiresAt: number } | null = null
export const googleFetch = e2eFetch('PAMIS_E2E_GOOGLE_URL')

function readConfig(): StoredConfig {
  return readJsonConfig<StoredConfig>(configPath())
}

function writeConfig(config: StoredConfig): void {
  writeJsonAtomic(configPath(), config)
}

function updateConfig(patch: Partial<StoredConfig>): StoredConfig {
  const next = { ...readConfig(), ...patch }
  writeConfig(next)
  return next
}

function sealToken(token: string): Pick<StoredConfig, 'refreshToken' | 'tokenEncrypted'> {
  if (!safeStorage.isEncryptionAvailable()) return { refreshToken: token, tokenEncrypted: false }
  return { refreshToken: safeStorage.encryptString(token).toString('base64'), tokenEncrypted: true }
}

let openedToken: { sealed: string; token: string | null } | null = null

function openToken(config: StoredConfig): string | null {
  if (!config.refreshToken) return null
  if (!config.tokenEncrypted) return config.refreshToken
  if (openedToken?.sealed !== config.refreshToken) {
    let token: string | null
    try {
      token = safeStorage.decryptString(Buffer.from(config.refreshToken, 'base64'))
    } catch {
      token = null
    }
    openedToken = { sealed: config.refreshToken, token }
  }
  return openedToken.token
}

function systemTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone
}

const SIGNED_OUT: Partial<StoredConfig> = {
  refreshToken: undefined,
  tokenEncrypted: undefined,
  scopes: undefined,
  email: undefined
}

function client(config: StoredConfig): ReturnType<typeof resolveClient> {
  return resolveClient(config, BUILTIN_GOOGLE_CLIENT)
}

function isConnected(config: StoredConfig): boolean {
  return Boolean(client(config) && openToken(config))
}

function isCalendarReady(config: StoredConfig): boolean {
  return isConnected(config) && grantedPermissions(config.scopes).calendar
}

export function isGcalConnected(): boolean {
  return isCalendarReady(readConfig())
}

export function getGcalStatus(): GcalStatus {
  const config = readConfig()
  const connected = isConnected(config)
  return {
    clientId: config.clientId ?? '',
    hasClientSecret: Boolean(config.clientSecret),
    connected,
    autoSync: config.autoSync ?? true,
    mode: clientMode(config),
    builtinAvailable: Boolean(BUILTIN_GOOGLE_CLIENT.clientId && BUILTIN_GOOGLE_CLIENT.clientSecret),
    email: connected ? config.email : undefined,
    permissions: connected ? grantedPermissions(config.scopes) : { calendar: false, drive: false }
  }
}

export function isGcalAutoSyncOn(): boolean {
  const config = readConfig()
  return isCalendarReady(config) && (config.autoSync ?? true)
}

export function saveGcalCredentials(clientId: string, clientSecret: string): GcalStatus {
  const config = readConfig()
  const trimmedId = clientId.trim()
  const clientChanged = trimmedId !== config.clientId
  const signOut = clientChanged && clientMode(config) === 'custom'
  updateConfig({
    clientId: trimmedId,
    clientSecret: clientSecret.trim() || config.clientSecret,
    ...(signOut ? { ...SIGNED_OUT, calendarId: undefined } : {})
  })
  if (signOut) accessToken = null
  return getGcalStatus()
}

export function setGcalAutoSync(enabled: boolean): GcalStatus {
  updateConfig({ autoSync: enabled })
  return getGcalStatus()
}

async function getAccessToken(forceRefresh: boolean): Promise<string> {
  if (!forceRefresh && accessToken && accessToken.expiresAt - 60_000 > Date.now()) {
    return accessToken.token
  }
  const config = readConfig()
  const refreshToken = openToken(config)
  const oauth = client(config)
  if (!oauth || !refreshToken) {
    throw new Error('O Google não está conectado.')
  }
  try {
    const refreshed = await refreshAccessToken(
      googleFetch,
      { ...oauth, refreshToken },
      Date.now()
    )
    accessToken = { token: refreshed.accessToken, expiresAt: refreshed.expiresAt }
    return refreshed.accessToken
  } catch (error) {
    if (error instanceof GoogleAuthRevokedError) {
      accessToken = null
      updateConfig(SIGNED_OUT)
    }
    throw error
  }
}

export const getGoogleAccessToken = getAccessToken

export function hasDrivePermission(): boolean {
  const config = readConfig()
  return isConnected(config) && grantedPermissions(config.scopes).drive
}

const api = createCalendarApi({ fetch: googleFetch, getAccessToken })

let recreating: Promise<string> | null = null

// Várias tasks podem descobrir ao mesmo tempo que a agenda sumiu; sem isto cada uma criaria a sua.
function recreateCalendar(failedId: string | undefined): Promise<string> {
  const current = readConfig().calendarId
  if (current && current !== failedId) return Promise.resolve(current)
  recreating ??= api
    .createCalendar(CALENDAR_NAME, systemTimeZone())
    .then((calendarId) => {
      updateConfig({ calendarId, calendarNamed: calendarId })
      return calendarId
    })
    .finally(() => {
      recreating = null
    })
  return recreating
}

let naming: Promise<void> | null = null

function ensureCalendarName(calendarId: string): Promise<void> {
  if (readConfig().calendarNamed === calendarId) return Promise.resolve()
  naming ??= api
    .renameLegacyCalendar(calendarId)
    .then(() => {
      updateConfig({ calendarNamed: calendarId })
    })
    .catch((error) => console.error('[gcal] falha ao renomear a agenda:', error))
    .finally(() => {
      naming = null
    })
  return naming
}

function waitForAuthCode(
  state: string
): Promise<{ redirectUri: string; code: Promise<string>; close: () => void }> {
  return new Promise((resolveServer, rejectServer) => {
    let settle: { resolve: (code: string) => void; reject: (error: Error) => void }
    const code = new Promise<string>((resolve, reject) => (settle = { resolve, reject }))
    code.catch(() => undefined)

    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const error = url.searchParams.get('error')
      const received = url.searchParams.get('code')
      // Só a resposta com o state desta tentativa conta; qualquer outra requisição local que
      // chegue na porta não pode encerrar o login.
      if ((!error && !received) || url.searchParams.get('state') !== state) {
        res.writeHead(400).end()
        return
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end('<p style="font-family:sans-serif">Pode fechar esta aba e voltar à Pamis.</p>')
      if (error) settle.reject(new Error(`O Google recusou a autorização: ${error}`))
      else settle.resolve(received!)
    })

    const timer = setTimeout(
      () => settle.reject(new Error('Tempo esgotado esperando a autorização do Google.')),
      LOGIN_TIMEOUT_MS
    )
    const close = (): void => {
      clearTimeout(timer)
      server.close()
    }

    server.on('error', rejectServer)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      resolveServer({ redirectUri: `http://127.0.0.1:${port}`, code, close })
    })
  })
}

function switchClientMode(mode: GoogleClientMode | undefined): StoredConfig {
  const config = readConfig()
  if (!mode || mode === clientMode(config)) return config
  accessToken = null
  return updateConfig({ ...SIGNED_OUT, calendarId: undefined, mode })
}

export async function connectGcal(
  permission: GooglePermission = 'calendar',
  mode?: GoogleClientMode
): Promise<GcalStatus> {
  const config = switchClientMode(mode)
  const oauth = client(config)
  if (!oauth) {
    throw new Error(
      clientMode(config) === 'builtin' ? NO_BUILTIN_CLIENT_MESSAGE : NO_CUSTOM_CLIENT_MESSAGE
    )
  }

  const state = randomBytes(16).toString('hex')
  const pkce = createPkcePair()
  const listener = await waitForAuthCode(state)
  try {
    await shell.openExternal(
      buildAuthUrl({
        clientId: oauth.clientId,
        redirectUri: listener.redirectUri,
        codeChallenge: pkce.challenge,
        state,
        scopes: authScopes(permission),
        loginHint: isConnected(config) ? config.email : undefined
      })
    )
    const code = await listener.code
    const tokens = await exchangeCode(
      fetch,
      {
        ...oauth,
        code,
        codeVerifier: pkce.verifier,
        redirectUri: listener.redirectUri
      },
      Date.now()
    )
    accessToken = { token: tokens.accessToken, expiresAt: tokens.expiresAt }
    updateConfig({
      ...sealToken(tokens.refreshToken),
      mode: clientMode(config),
      scopes: tokens.scopes,
      email: emailFromIdToken(tokens.idToken) ?? config.email,
      autoSync: config.autoSync ?? true
    })
  } finally {
    listener.close()
  }

  const after = readConfig()
  if (grantedPermissions(after.scopes).calendar) {
    if (after.calendarId) await ensureCalendarName(after.calendarId)
    else await recreateCalendar(undefined)
    void retryGcalDeletes()
  }
  return getGcalStatus()
}

export async function disconnectGcal(): Promise<GcalStatus> {
  const config = readConfig()
  const token = openToken(config)
  if (token) await revokeToken(fetch, token).catch(() => undefined)
  accessToken = null
  updateConfig(SIGNED_OUT)
  return getGcalStatus()
}

function toPlanInput(task: Task): GcalTaskInput {
  return {
    id: task.id,
    name: task.name,
    description: task.description,
    status: task.status,
    project_name: task.project_name,
    scheduled_date: task.scheduled_date,
    due_date: task.due_date,
    scheduled_time: task.scheduled_time,
    scheduled_end_time: task.scheduled_end_time,
    due_time: task.due_time,
    time_limit_seconds: task.time_limit_seconds,
    gcal_sync: Boolean(task.gcal_sync)
  }
}

async function runTaskSync(taskId: number): Promise<void> {
  const config = readConfig()
  if (!isCalendarReady(config)) return
  const calendarId = config.calendarId ?? (await recreateCalendar(undefined))
  await ensureCalendarName(calendarId)

  const task = getTask(taskId)
  const timeZone = systemTimeZone()
  await reconcileTaskEvents(api, {
    calendarId,
    taskId,
    desired: buildDesiredEvents(
      task ? toPlanInput(task) : null,
      task ? getTimeBlocksForTask(taskId) : [],
      timeZone
    ),
    timeZone,
    recreateCalendar: () => recreateCalendar(calendarId)
  })
  const pending = readConfig().pendingDeletes
  if (pending?.includes(taskId)) {
    updateConfig({ pendingDeletes: pending.filter((id) => id !== taskId) })
  }
}

export const syncTaskToGoogle = createKeyedQueue(runTaskSync)

/** Task apagada fica pendente até um sync dela dar certo: sem isso, um erro deixa o evento órfão. */
export function queueGcalDeletes(taskIds: number[]): void {
  if (taskIds.length === 0) return
  const pending = new Set([...(readConfig().pendingDeletes ?? []), ...taskIds])
  updateConfig({ pendingDeletes: [...pending] })
}

let retryingDeletes = false

export async function retryGcalDeletes(): Promise<void> {
  if (retryingDeletes || !isGcalConnected()) return
  retryingDeletes = true
  try {
    for (const id of readConfig().pendingDeletes ?? []) {
      await syncTaskToGoogle(id).catch((error) =>
        console.error(`[gcal] exclusão pendente da tarefa ${id} falhou de novo:`, error)
      )
    }
  } finally {
    retryingDeletes = false
  }
}

export async function syncAllToGoogle(): Promise<{ success: number; failed: number }> {
  await retryGcalDeletes()
  let success = 0
  let failed = 0
  for (const id of listGcalSyncedTaskIds()) {
    try {
      await syncTaskToGoogle(id)
      success++
    } catch (error) {
      if (error instanceof GoogleAuthRevokedError) throw error
      console.error(`[gcal] falha ao sincronizar a tarefa ${id}:`, error)
      failed++
    }
  }
  return { success, failed }
}
