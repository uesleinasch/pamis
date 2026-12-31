import { BrowserWindow, Notification } from 'electron'
import type { FeedCounts, FeedItem, FeedListFilters, PublishFeedInput } from '@shared/types'
import { feedDb, getWorkflowPrefs } from './database'
import * as fq from './feedQueries'
import { navigateApp } from './mcp/effects'

const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000

// O Electron não segura a Notification: sem esta referência ela pode ser coletada antes do clique.
const liveNotifications = new Set<Notification>()

export function showSystemNotification(title: string, body: string, route?: string): void {
  if (!Notification.isSupported()) return
  const notification = new Notification({ title, body })
  liveNotifications.add(notification)
  const release = (): void => {
    liveNotifications.delete(notification)
  }
  notification.on('close', release)
  notification.on('failed', release)
  notification.on('click', () => {
    release()
    if (route) navigateApp(route)
  })
  notification.show()
}

function refreshFeed(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('feed:refresh')
  }
}

/** Grava no Feed e mostra a notificação do sistema se a origem estiver ligada. */
export function publishFeed(
  input: PublishFeedInput,
  opts: { silent?: boolean } = {}
): FeedItem | null {
  const item = fq.publishFeedItem(feedDb(), input)
  if (!item) return null
  refreshFeed()
  if (!opts.silent && getWorkflowPrefs().feedSystemNotices[item.origin]) {
    showSystemNotification(item.title, item.body, item.route ?? undefined)
  }
  return item
}

/** Para avisos colaterais: uma falha do Feed não pode derrubar quem avisa. */
export function tellFeed(input: PublishFeedInput): void {
  try {
    publishFeed(input)
  } catch (error) {
    console.error('[feed] falha ao publicar:', error)
  }
}

export function tellSyncError(integration: fq.SyncIntegration, message: string): void {
  tellFeed(fq.syncErrorFeedInput(integration, message))
}

export const listFeed = (filters?: FeedListFilters): FeedItem[] =>
  fq.listFeedItems(feedDb(), filters)

export const getFeedItem = (id: number): FeedItem | null => fq.getFeedItem(feedDb(), id)

export const countFeed = (): FeedCounts => fq.feedCounts(feedDb())

export function markFeed(ids: number[] | 'all', read: boolean): number {
  const changed = fq.markFeedRead(feedDb(), ids, read)
  if (changed) refreshFeed()
  return changed
}

export function deleteFeed(ids: number[]): number {
  const deleted = fq.deleteFeedItems(feedDb(), ids)
  if (deleted) refreshFeed()
  return deleted
}

type AnswerListener = (item: FeedItem, rules: string[]) => void
const answerListeners = new Set<AnswerListener>()

/** Quem perguntou (o runner de workflows) segue com a resposta. */
export function onFeedAnswered(listener: AnswerListener): void {
  answerListeners.add(listener)
}

/** `rules`: as regras do "Sempre permitir" no lugar da regra do próprio pedido. */
export function answerFeed(id: number, answer: string, rules: string[] = []): FeedItem {
  const item = fq.answerFeedItem(feedDb(), id, answer)
  refreshFeed()
  for (const listener of answerListeners) {
    try {
      listener(item, rules)
    } catch (error) {
      console.error('[feed] falha ao seguir a resposta:', error)
    }
  }
  return item
}

export function expireQuestions(of: 'run_id' | 'step_id', id: number, reason: string): void {
  if (fq.expireQuestions(feedDb(), of, id, reason)) refreshFeed()
}

export function expireDueQuestions(reason: string): FeedItem[] {
  const items = fq.expireDueQuestions(feedDb(), reason)
  if (items.length) refreshFeed()
  return items
}

function prune(): void {
  try {
    if (fq.pruneFeed(feedDb())) refreshFeed()
  } catch (error) {
    console.error('[feed] falha na poda:', error)
  }
}

let retentionTimer: NodeJS.Timeout | null = null

export function startFeedRetention(): void {
  prune()
  retentionTimer = setInterval(prune, PRUNE_INTERVAL_MS)
}

export function stopFeedRetention(): void {
  if (retentionTimer) clearInterval(retentionTimer)
  retentionTimer = null
}
