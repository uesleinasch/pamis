import { randomBytes } from 'node:crypto'
import { GoogleApiError, REQUEST_TIMEOUT_MS } from './googleCalendarApi'
import type { FetchFn } from './googleOAuth'

const API_URL = 'https://www.googleapis.com/drive/v3'
const UPLOAD_URL = 'https://www.googleapis.com/upload/drive/v3'
const FILE_FIELDS = 'id,name,trashed'
const RETRY_DELAY_MS = 1000
export const UPLOAD_TIMEOUT_MS = 5 * 60_000

export const FOLDER_MIME = 'application/vnd.google-apps.folder'
export const MY_DRIVE = 'root'

export interface DriveFile {
  id: string
  name?: string
  trashed?: boolean
}

export interface DriveApiDeps {
  fetch: FetchFn
  getAccessToken: (forceRefresh: boolean) => Promise<string>
  sleep?: (ms: number) => Promise<void>
  timeoutMs?: number
}

export interface DriveApi {
  getFile: (id: string) => Promise<DriveFile | null>
  createFolder: (name: string, parentId: string) => Promise<DriveFile>
  rename: (id: string, name: string) => Promise<void>
  uploadNew: (
    name: string,
    parentId: string,
    mimeType: string,
    data: Uint8Array
  ) => Promise<DriveFile>
  uploadUpdate: (id: string, mimeType: string, data: Uint8Array) => Promise<DriveFile | null>
  trash: (id: string) => Promise<void>
}

const defaultSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function parseBody(text: string): { error?: { message?: string } } | undefined {
  if (!text) return undefined
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function multipartBody(
  metadata: Record<string, unknown>,
  mimeType: string,
  data: Uint8Array,
  boundary: string
): Uint8Array {
  const head =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`
  const tail = `\r\n--${boundary}--`
  return Buffer.concat([Buffer.from(head, 'utf8'), Buffer.from(data), Buffer.from(tail, 'utf8')])
}

export const driveFileUrl = (id: string): string => `https://drive.google.com/file/d/${id}/view`
export const driveFolderUrl = (id: string): string => `https://drive.google.com/drive/folders/${id}`

export function createDriveApi(deps: DriveApiDeps): DriveApi {
  const sleep = deps.sleep ?? defaultSleep

  async function request<T>(
    method: string,
    url: string,
    body?: { contentType: string; data: Uint8Array | string },
    notFoundAsNull = false
  ): Promise<T | null> {
    let token = await deps.getAccessToken(false)
    let refreshed = false
    let retried = false

    for (;;) {
      let response: Response
      try {
        response = await deps.fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { 'Content-Type': body.contentType } : {})
          },
          body: body?.data as BodyInit | undefined,
          signal: AbortSignal.timeout(
            deps.timeoutMs ?? (url.startsWith(UPLOAD_URL) ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS)
          )
        })
      } catch (error) {
        if (retried) throw error
        retried = true
        await sleep(RETRY_DELAY_MS)
        continue
      }

      if (response.status === 401 && !refreshed) {
        refreshed = true
        token = await deps.getAccessToken(true)
        continue
      }
      if ((response.status === 429 || response.status >= 500) && !retried) {
        retried = true
        await sleep(RETRY_DELAY_MS)
        continue
      }
      if (response.status === 404 && notFoundAsNull) return null

      const text = await response.text()
      const data = parseBody(text)
      if (!response.ok) {
        const message = data?.error?.message || `Google Drive: HTTP ${response.status}`
        throw new GoogleApiError(response.status, message)
      }
      return data as T
    }
  }

  const json = (value: unknown): { contentType: string; data: string } => ({
    contentType: 'application/json',
    data: JSON.stringify(value)
  })

  const multipart = (
    metadata: Record<string, unknown>,
    mimeType: string,
    data: Uint8Array
  ): { contentType: string; data: Uint8Array } => {
    const boundary = `pamis-${randomBytes(12).toString('hex')}`
    return {
      contentType: `multipart/related; boundary=${boundary}`,
      data: multipartBody(metadata, mimeType, data, boundary)
    }
  }

  return {
    getFile: (id) =>
      request<DriveFile>(
        'GET',
        `${API_URL}/files/${encodeURIComponent(id)}?fields=${FILE_FIELDS}`,
        undefined,
        true
      ),
    async createFolder(name, parentId) {
      return (await request<DriveFile>(
        'POST',
        `${API_URL}/files?fields=${FILE_FIELDS}`,
        json({ name, mimeType: FOLDER_MIME, parents: [parentId] })
      ))!
    },
    async rename(id, name) {
      await request('PATCH', `${API_URL}/files/${encodeURIComponent(id)}?fields=id`, json({ name }))
    },
    async uploadNew(name, parentId, mimeType, data) {
      return (await request<DriveFile>(
        'POST',
        `${UPLOAD_URL}/files?uploadType=multipart&fields=${FILE_FIELDS}`,
        multipart({ name, parents: [parentId] }, mimeType, data)
      ))!
    },
    uploadUpdate: (id, mimeType, data) =>
      request<DriveFile>(
        'PATCH',
        `${UPLOAD_URL}/files/${encodeURIComponent(id)}?uploadType=media&fields=${FILE_FIELDS}`,
        { contentType: mimeType, data },
        true
      ),
    async trash(id) {
      await request(
        'PATCH',
        `${API_URL}/files/${encodeURIComponent(id)}?fields=id`,
        json({ trashed: true }),
        true
      )
    }
  }
}
