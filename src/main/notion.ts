import { Client } from '@notionhq/client'
import { app, safeStorage } from 'electron'
import path from 'path'
import fs from 'fs'
import type { NotesOwner, Task, Tag } from '@shared/types'
import { drawingPreviewPath } from './drawingAssets'
import {
  collectImageAssetIds,
  notesToNotionBlocks,
  plainTextToRichText,
  type ImageResolver,
  type NotionBlock
} from './notionBlocks'
import { getNoteAsset, setNoteAssetUpload } from './database'
import { uploadImageToNotion } from './notionFileUpload'
import { getAssetFilePath } from './notesAssets'
import { bodyBlockIdsToDelete } from './notionNotebookPlan'
import { isNotionResourceGone } from './notionErrors'
import { e2eBaseUrl } from './e2eOverride'
import { createKeyedSerial } from './debouncedSerialQueue'
import { publishFeed } from './mcp/effects'
import { readJsonConfig, writeJsonAtomic } from './jsonConfigFile'
import { openSecret, sealSecret, type Cipher } from './secretSeal'

// Caminho do arquivo de configuração
function configPath(): string {
  return path.join(app.getPath('userData'), 'notion-config.json')
}

// O file_upload do Notion expira ~1h após a criação; renovamos com folga.
const UPLOAD_TTL_MS = 55 * 60 * 1000

// Interface de configuração do Notion
export interface NotionConfig {
  apiKey: string
  pageId?: string // Agora é opcional - será criado automaticamente
  databaseId?: string
  autoSync: boolean
  lastSync?: string
  notebooksRootPageId?: string
}

// Tipos de cor do Notion
type NotionColor =
  | 'default'
  | 'gray'
  | 'brown'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'red'

// Mapeamento de status
const STATUS_MAP: Record<string, string> = {
  inbox: 'Inbox',
  aguardando: 'Aguardando',
  proximas: 'Próximas',
  executando: 'Executando',
  finalizada: 'Finalizada'
}

// Mapeamento de categorias
const CATEGORY_MAP: Record<string, string> = {
  urgente: 'Urgente',
  prioridade: 'Prioridade',
  normal: 'Normal',
  time_leak: 'Time Leak'
}

let notionClient: Client | null = null
let currentConfig: NotionConfig | null = null

// ===================== CONFIGURAÇÃO =====================

interface StoredNotionConfig extends NotionConfig {
  keyEncrypted?: boolean
}

let unreadableKey: string | null = null

const cipher = (): Cipher | null => (safeStorage?.isEncryptionAvailable() ? safeStorage : null)

function writeStored(config: NotionConfig): void {
  const sealed =
    !config.apiKey && unreadableKey
      ? { value: unreadableKey, encrypted: true }
      : sealSecret(cipher(), config.apiKey)
  writeJsonAtomic(configPath(), { ...config, apiKey: sealed.value, keyEncrypted: sealed.encrypted })
}

export function loadNotionConfig(): NotionConfig | null {
  try {
    if (!fs.existsSync(configPath())) return null
    const { keyEncrypted, ...stored } = readJsonConfig<StoredNotionConfig>(configPath())
    if (Object.keys(stored).length === 0) return null
    const apiKey = openSecret(cipher(), { value: stored.apiKey ?? '', encrypted: !!keyEncrypted })
    currentConfig = { ...stored, apiKey: apiKey ?? '' }
    notionClient = null
    if (apiKey === null) {
      warnUnreadableKey(stored.apiKey)
    } else {
      unreadableKey = null
      if (!keyEncrypted && apiKey && cipher()) writeStored(currentConfig)
    }
    return currentConfig
  } catch (error) {
    console.error('Erro ao carregar configuração do Notion:', error)
  }
  return null
}

function warnUnreadableKey(sealed: string): void {
  if (unreadableKey === sealed) return
  unreadableKey = sealed
  try {
    publishFeed({
      origin: 'integracao',
      sub_origin: 'Notion',
      tone: 'aviso',
      title: 'A chave do Notion não abre nesta máquina',
      body: 'Ela é cifrada pelo chaveiro do sistema e veio de outra máquina (por um backup) ou o chaveiro mudou. Informe a chave de novo em Configurações → Notion; o banco "GTD APP" e as páginas continuam os mesmos.',
      route: '/settings?section=notion'
    })
  } catch (error) {
    console.error('[notion] falha ao avisar da chave ilegível:', error)
  }
}

export function saveNotionConfig(config: NotionConfig): void {
  try {
    writeStored(config)
    if (config.apiKey) unreadableKey = null
    currentConfig = config
    // Reinicializar cliente com nova configuração
    if (config.apiKey) {
      notionClient = new Client({
        auth: config.apiKey,
        baseUrl: e2eBaseUrl('PAMIS_E2E_NOTION_URL')
      })
    }
  } catch (error) {
    console.error('Erro ao salvar configuração do Notion:', error)
    throw error
  }
}

export function getNotionConfig(): NotionConfig | null {
  if (!currentConfig || (!currentConfig.apiKey && unreadableKey)) {
    loadNotionConfig()
  }
  return currentConfig
}

function patchNotionConfig(patch: Partial<NotionConfig>): void {
  const current = getNotionConfig()
  if (current) saveNotionConfig({ ...current, ...patch })
}

/** A tela pode ter uma cópia velha da config: os ids que o main descobre não vêm dela. */
export function saveNotionSettings(settings: NotionConfig): void {
  const current = getNotionConfig()
  saveNotionConfig({
    ...settings,
    pageId: settings.pageId ?? current?.pageId,
    databaseId: current?.databaseId,
    notebooksRootPageId: current?.notebooksRootPageId,
    lastSync: current?.lastSync
  })
}

export function clearNotionConfig(): void {
  try {
    if (fs.existsSync(configPath())) {
      fs.unlinkSync(configPath())
    }
    currentConfig = null
    unreadableKey = null
    notionClient = null
  } catch (error) {
    console.error('Erro ao limpar configuração do Notion:', error)
  }
}

// ===================== CLIENTE =====================

export function getNotionClient(): Client {
  return getClient()
}

function getClient(): Client {
  if (!notionClient) {
    const config = getNotionConfig()
    if (!config || !config.apiKey) {
      throw new Error('Notion não está configurado. Configure a API Key nas configurações.')
    }
    notionClient = new Client({
      auth: config.apiKey,
      baseUrl: e2eBaseUrl('PAMIS_E2E_NOTION_URL')
    })
  }
  return notionClient
}

// ===================== BANCO DE DADOS =====================

// Buscar um database existente chamado "GTD APP" que a integração tenha acesso
// e que tenha as propriedades necessárias
async function findExistingDatabase(client: Client): Promise<string | null> {
  const response = await client.search({
    query: 'GTD APP'
  })

  for (const result of response.results) {
    // Verificar se é um database pelo objeto ou propriedades
    if ('object' in result) {
      const obj = result as {
        object: string
        id: string
        title?: Array<{ plain_text?: string }>
        properties?: Record<string, unknown>
      }
      if (obj.object === 'database' && obj.title) {
        const title = obj.title.map((t) => t.plain_text || '').join('')
        if (title === 'GTD APP') {
          // Verificar se tem as propriedades necessárias
          if (obj.properties && 'Nome' in obj.properties && 'ID Local' in obj.properties) {
            console.log('Database GTD APP válido encontrado:', obj.id)
            return obj.id
          } else {
            console.log('Database GTD APP encontrado mas sem propriedades corretas, ignorando...')
          }
        }
      }
    }
  }
  return null
}

// Encontrar uma página que podemos usar como parent para criar o database
// A integração PRECISA ter sido conectada manualmente a pelo menos uma página
export async function findAccessibleParentPage(client: Client): Promise<string> {
  const searchResponse = await client.search({
    filter: {
      property: 'object',
      value: 'page'
    },
    page_size: 10
  })

  if (searchResponse.results.length === 0) {
    throw new Error(
      'Nenhuma página acessível encontrada. Por favor, conecte a integração a pelo menos uma página no Notion ' +
        '(abra a página → menu ⋯ → Conexões → Adicionar sua integração).'
    )
  }

  // Preferir páginas que não são filhas de database (páginas normais)
  for (const result of searchResponse.results) {
    if ('parent' in result) {
      const parent = result.parent as { type: string }
      // Páginas com parent tipo "workspace" ou "page_id" são preferíveis
      if (parent.type === 'workspace' || parent.type === 'page_id') {
        console.log('Página acessível encontrada:', result.id)
        return result.id
      }
    }
  }

  // Se não encontrou página ideal, usar a primeira disponível
  const firstPage = searchResponse.results[0]
  console.log('Usando primeira página disponível:', firstPage.id)
  return firstPage.id
}

// Verificar se uma página específica está acessível
export async function isPageAccessible(client: Client, pageId: string): Promise<boolean> {
  try {
    await client.pages.retrieve({ page_id: pageId })
    return true
  } catch (error) {
    if (isNotionResourceGone(error)) return false
    throw error
  }
}

async function isDatabaseAccessible(client: Client, databaseId: string): Promise<boolean> {
  try {
    await client.databases.retrieve({ database_id: databaseId })
    return true
  } catch (error) {
    if (isNotionResourceGone(error)) return false
    throw error
  }
}

export async function createGTDDatabase(): Promise<string> {
  const client = getClient()
  const config = getNotionConfig()

  if (!config) {
    throw new Error('Notion não está configurado.')
  }

  try {
    // 1. Verificar se já existe um database "GTD APP" acessível via search
    const existingDb = await findExistingDatabase(client)
    if (existingDb) {
      console.log('Database GTD APP encontrado via search:', existingDb)
      patchNotionConfig({ databaseId: existingDb })
      return existingDb
    }

    // 2. Determinar qual página usar como parent
    let pageId = config.pageId

    // Se temos um pageId salvo, verificar se ainda está acessível
    if (pageId) {
      const accessible = await isPageAccessible(client, pageId)
      if (!accessible) {
        console.log('Página salva não está mais acessível, buscando nova...')
        pageId = undefined
        // Limpar pageId inválido da config
        patchNotionConfig({ pageId: undefined })
      }
    }

    // 3. Se não temos pageId válido, encontrar uma página acessível
    if (!pageId) {
      pageId = await findAccessibleParentPage(client)

      // Salvar o pageId encontrado
      patchNotionConfig({ pageId })
    }

    // 4. Criar o banco de dados "GTD APP" dentro da página
    console.log('Criando database GTD APP na página:', pageId)

    const response = await client.databases.create({
      parent: {
        type: 'page_id',
        page_id: pageId
      },
      title: [
        {
          type: 'text',
          text: {
            content: 'GTD APP'
          }
        }
      ],
      icon: {
        type: 'emoji',
        emoji: '📋'
      },
      properties: {
        Nome: {
          title: {}
        },
        Descrição: {
          rich_text: {}
        },
        Status: {
          select: {
            options: [
              { name: 'Inbox', color: 'gray' },
              { name: 'Aguardando', color: 'yellow' },
              { name: 'Próximas', color: 'blue' },
              { name: 'Executando', color: 'green' },
              { name: 'Finalizada', color: 'purple' }
            ]
          }
        },
        Categoria: {
          select: {
            options: [
              { name: 'Urgente', color: 'red' },
              { name: 'Prioridade', color: 'orange' },
              { name: 'Normal', color: 'blue' },
              { name: 'Time Leak', color: 'yellow' }
            ]
          }
        },
        'Fonte/Tags': {
          multi_select: {
            options: []
          }
        },
        Contextos: {
          multi_select: {
            options: []
          }
        },
        Projeto: {
          select: {
            options: []
          }
        },
        'Link Externo': {
          url: {}
        },
        'Jira Key': {
          rich_text: {}
        },
        'Tempo Total (min)': {
          number: {
            format: 'number'
          }
        },
        'Limite (min)': {
          number: {
            format: 'number'
          }
        },
        'Em Execução': {
          checkbox: {}
        },
        Arquivada: {
          checkbox: {}
        },
        'Criado em': {
          date: {}
        },
        'Atualizado em': {
          date: {}
        },
        'ID Local': {
          number: {
            format: 'number'
          }
        }
      }
    })

    // 5. Salvar database ID na configuração
    patchNotionConfig({ pageId, databaseId: response.id })

    console.log('Banco de dados GTD APP criado com sucesso:', response.id)
    return response.id
  } catch (error) {
    console.error('Erro ao criar banco de dados:', error)
    throw error
  }
}

export async function findOrCreateDatabase(): Promise<string> {
  const client = getClient()
  const config = getNotionConfig()

  // Se já temos um database ID, verificar se ainda está acessível
  if (config?.databaseId) {
    const accessible = await isDatabaseAccessible(client, config.databaseId)
    if (accessible) {
      return config.databaseId
    }

    publishFeed({
      origin: 'integracao',
      sub_origin: 'Notion',
      tone: 'aviso',
      title: 'O banco "GTD APP" do Notion não está mais acessível',
      body: 'Ele foi apagado ou a integração perdeu o acesso. A Pamis vai usar outro banco "GTD APP" a que tenha acesso ou criar um novo; até conseguir, o banco salvo fica na configuração e cada sincronização que falhar aparece aqui.',
      route: '/settings?section=notion',
      dedupe_key: `notion:db-gone:${config.databaseId}`
    })
  }

  // Criar novo banco de dados
  return createGTDDatabase()
}

// ===================== SINCRONIZAÇÃO =====================

function formatSecondsToMinutes(seconds: number): number {
  return Math.round(seconds / 60)
}

function getNotionColorForName(name: string): NotionColor {
  const colors: NotionColor[] = ['blue', 'green', 'orange', 'pink', 'purple', 'red', 'yellow']
  const hash = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0)
  return colors[hash % colors.length]
}

function getNotionColorForTag(_tag: Tag): NotionColor {
  return getNotionColorForName(_tag.name)
}

// Garante que o database tenha as propriedades Contextos, Projeto, Tarefa Pai, Link Externo e Jira Key.
// Idempotente e com cache em memória; adiciona as que faltam (inclui databases já provisionados).
let schemaEnsuredFor: string | null = null

async function ensureNotionSchema(client: Client, databaseId: string): Promise<void> {
  if (schemaEnsuredFor === databaseId) return
  try {
    const db = await client.databases.retrieve({ database_id: databaseId })
    const props = (db as { properties?: Record<string, unknown> }).properties || {}
    const toAdd: Record<string, unknown> = {}
    if (!('Contextos' in props)) toAdd['Contextos'] = { multi_select: { options: [] } }
    if (!('Projeto' in props)) toAdd['Projeto'] = { select: { options: [] } }
    if (!('Tarefa Pai' in props)) {
      toAdd['Tarefa Pai'] = {
        relation: { database_id: databaseId, type: 'single_property', single_property: {} }
      }
    }
    if (!('Link Externo' in props)) toAdd['Link Externo'] = { url: {} }
    if (!('Jira Key' in props)) toAdd['Jira Key'] = { rich_text: {} }
    if (Object.keys(toAdd).length > 0) {
      await client.databases.update({
        database_id: databaseId,
        properties: toAdd as Parameters<typeof client.databases.update>[0]['properties']
      })
      console.log('Schema do Notion atualizado')
    }
    schemaEnsuredFor = databaseId
  } catch (error) {
    console.error('Erro ao garantir schema do Notion:', error)
  }
}

const notionTaskQueue = createKeyedSerial<number>()

export function syncTaskToNotion(task: Task): Promise<string> {
  return notionTaskQueue(task.id, () => writeTaskPage(task))
}

async function writeTaskPage(task: Task): Promise<string> {
  const client = getClient()
  const databaseId = await findOrCreateDatabase()
  await ensureNotionSchema(client, databaseId)

  // Verificar se a tarefa já existe no Notion (pelo ID local)
  const existingPage = await findTaskInNotion(task.id)

  // Relação com a tarefa pai (subtarefas). Requer a pai já sincronizada.
  let parentRelation: Array<{ id: string }> = []
  if (task.parent_task_id) {
    const parentPageId = await findTaskInNotion(task.parent_task_id)
    if (parentPageId) {
      parentRelation = [{ id: parentPageId }]
    }
  }

  const properties = {
    Nome: {
      title: plainTextToRichText(task.name)
    },
    Descrição: {
      rich_text: plainTextToRichText(task.description)
    },
    Status: {
      select: {
        name: STATUS_MAP[task.status] || 'Inbox'
      }
    },
    Categoria: {
      select: {
        name: CATEGORY_MAP[task.category] || 'Normal'
      }
    },
    'Fonte/Tags': {
      multi_select:
        task.tags?.map((tag) => ({
          name: tag.name,
          color: getNotionColorForTag(tag)
        })) || []
    },
    Contextos: {
      multi_select:
        task.contexts?.map((ctx) => ({
          name: ctx.name,
          color: getNotionColorForName(ctx.name)
        })) || []
    },
    Projeto: task.project_name ? { select: { name: task.project_name } } : { select: null },
    'Tarefa Pai': {
      relation: parentRelation
    },
    'Link Externo': {
      url: task.external_url || null
    },
    'Jira Key': {
      rich_text: task.jira_key ? [{ text: { content: task.jira_key } }] : []
    },
    'Tempo Total (min)': {
      number: formatSecondsToMinutes(task.total_seconds)
    },
    'Limite (min)': {
      number: task.time_limit_seconds ? formatSecondsToMinutes(task.time_limit_seconds) : null
    },
    'Em Execução': {
      checkbox: task.is_running
    },
    Arquivada: {
      checkbox: task.is_archived
    },
    'Criado em': {
      date: {
        start: task.created_at
      }
    },
    'Atualizado em': {
      date: {
        start: task.updated_at
      }
    },
    'ID Local': {
      number: task.id
    }
  }

  if (existingPage) {
    // Atualizar página existente
    const response = await client.pages.update({
      page_id: existingPage,
      properties: properties as Parameters<typeof client.pages.update>[0]['properties']
    })
    console.log('Tarefa atualizada no Notion:', task.name)
    return response.id
  } else {
    // Criar nova página
    const response = await client.pages.create({
      parent: {
        type: 'database_id',
        database_id: databaseId
      },
      properties: properties as Parameters<typeof client.pages.create>[0]['properties']
    })
    console.log('Tarefa criada no Notion:', task.name)
    return response.id
  }
}

async function buildDrawingBlock(
  client: Client,
  owner: NotesOwner,
  drawing: string | null
): Promise<NotionBlock | null> {
  if (!drawing) return null

  const filePath = drawingPreviewPath(owner)
  if (!fs.existsSync(filePath)) return null

  try {
    const id = await uploadImageToNotion(
      client,
      filePath,
      'image/png',
      `desenho-${owner.kind}-${owner.id}.png`
    )
    return { object: 'block', type: 'image', image: { type: 'file_upload', file_upload: { id } } }
  } catch (error) {
    console.error('Falha ao subir o desenho para o Notion:', error)
    return null
  }
}

async function resolveNoteImages(client: Client, notes: string | null): Promise<ImageResolver> {
  const now = Date.now()
  const imageMap = new Map<string, string>()
  for (const assetId of collectImageAssetIds(notes)) {
    const asset = getNoteAsset(assetId)
    if (!asset) continue
    const cacheValid =
      asset.notion_file_upload_id &&
      asset.notion_uploaded_at &&
      now - asset.notion_uploaded_at < UPLOAD_TTL_MS
    if (cacheValid && asset.notion_file_upload_id) {
      imageMap.set(assetId, asset.notion_file_upload_id)
      continue
    }
    const filePath = getAssetFilePath(assetId)
    if (!filePath) continue
    try {
      const fileUploadId = await uploadImageToNotion(client, filePath, asset.mime, asset.filename)
      setNoteAssetUpload(assetId, fileUploadId, now)
      imageMap.set(assetId, fileUploadId)
    } catch (error) {
      console.error('Falha ao subir imagem para o Notion:', error)
    }
  }
  return (id) => imageMap.get(id) ?? null
}

/**
 * Reescreve o corpo de uma página do Notion com as notas ricas (Tiptap ou o legado Editor.js) e,
 * ao final, o PNG do desenho. O Notion não tem "replace all children": escrevemos o corpo novo e só
 * então apagamos o antigo (menos as subpáginas, que também são blocos); falha no meio desfaz o que
 * foi escrito e deixa a página como estava.
 */
export async function replacePageBody(
  client: Client,
  notionPageId: string,
  owner: NotesOwner,
  notes: string | null,
  drawing: string | null
): Promise<void> {
  let cursor: string | undefined = undefined
  const existing: { id: string; type: string }[] = []
  do {
    const res = await client.blocks.children.list({
      block_id: notionPageId,
      start_cursor: cursor,
      page_size: 100
    })
    for (const block of res.results) {
      existing.push({ id: block.id, type: 'type' in block ? block.type : '' })
    }
    cursor = res.has_more ? (res.next_cursor ?? undefined) : undefined
  } while (cursor)

  const blocks = notesToNotionBlocks(notes, await resolveNoteImages(client, notes))

  // O desenho é reenviado a cada sync: o PNG é regravado a cada save e não há asset id para
  // servir de chave de cache, como acontece com as imagens da nota.
  const drawingBlock = await buildDrawingBlock(client, owner, drawing)
  if (drawingBlock) blocks.push(drawingBlock)

  const appended: string[] = []
  try {
    for (let i = 0; i < blocks.length; i += 100) {
      const res = await client.blocks.children.append({
        block_id: notionPageId,
        children: blocks.slice(i, i + 100) as Parameters<
          typeof client.blocks.children.append
        >[0]['children']
      })
      appended.push(...res.results.map((block) => block.id))
    }
  } catch (error) {
    await deleteBlocks(client, appended)
    throw error
  }
  await deleteBlocks(client, bodyBlockIdsToDelete(existing))
}

async function deleteBlocks(client: Client, blockIds: string[]): Promise<void> {
  for (const blockId of blockIds) {
    try {
      await client.blocks.delete({ block_id: blockId })
    } catch (error) {
      console.error('Erro ao deletar bloco do Notion:', error)
    }
  }
}

export function syncTaskNotesToNotion(task: Task): Promise<void> {
  return notionTaskQueue(task.id, async () => {
    const pageId = await writeTaskPage(task)
    await replacePageBody(
      getClient(),
      pageId,
      { kind: 'task', id: task.id },
      task.notes ?? null,
      task.drawing ?? null
    )
  })
}

export async function findTaskInNotion(localId: number): Promise<string | null> {
  const client = getClient()
  const config = getNotionConfig()

  if (!config?.databaseId) {
    return null
  }

  if (!(await isDatabaseAccessible(client, config.databaseId))) return null

  const response = await client.databases.query({
    database_id: config.databaseId,
    filter: {
      property: 'ID Local',
      number: {
        equals: localId
      }
    }
  })
  return response.results[0]?.id ?? null
}

export async function syncAllTasks(tasks: Task[]): Promise<{ success: number; failed: number }> {
  let success = 0
  let failed = 0

  for (const task of tasks) {
    try {
      await syncTaskToNotion(task)
      success++
    } catch (error) {
      console.error(`Erro ao sincronizar tarefa ${task.id}:`, error)
      failed++
    }
  }

  // Atualizar última sincronização
  const config = getNotionConfig()
  if (config) {
    saveNotionConfig({
      ...config,
      lastSync: new Date().toISOString()
    })
  }

  return { success, failed }
}

export function deleteTaskFromNotion(localId: number): Promise<boolean> {
  return notionTaskQueue(localId, async () => {
    const pageId = await findTaskInNotion(localId)
    if (!pageId) return false
    await getClient().pages.update({ page_id: pageId, archived: true })
    return true
  })
}

// ===================== TESTE DE CONEXÃO =====================

export async function testNotionConnection(): Promise<{ success: boolean; message: string }> {
  try {
    const client = getClient()
    const config = getNotionConfig()

    // Se tiver pageId, testar acesso à página
    if (config?.pageId) {
      try {
        await client.pages.retrieve({ page_id: config.pageId })
        return { success: true, message: 'Conexão bem-sucedida! Página acessível.' }
      } catch {
        // Page ID pode estar incorreto, mas API Key pode estar OK
      }
    }

    // Testar fazendo uma busca simples no workspace
    const searchResult = await client.search({ page_size: 1 })
    if (searchResult.results.length > 0) {
      return {
        success: true,
        message: 'Conexão bem-sucedida! API Key válida e workspace acessível.'
      }
    }

    return {
      success: true,
      message:
        'API Key válida, mas nenhuma página encontrada. Conecte a integração a pelo menos uma página.'
    }
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Erro desconhecido'
    return { success: false, message: `Falha na conexão: ${errorMessage}` }
  }
}
