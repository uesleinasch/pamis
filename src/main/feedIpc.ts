import { ipcMain } from 'electron'
import { z } from 'zod'
import { FEED_ORIGINS, FEED_STATES } from '@shared/feed'
import type { FeedOrigin, FeedState } from '@shared/types'
import * as feed from './feedService'

const ID = z.number().int().positive()

const FILTERS = z
  .object({
    origin: z.custom<FeedOrigin>((v) => FEED_ORIGINS.includes(v as FeedOrigin)),
    state: z.custom<FeedState>((v) => FEED_STATES.includes(v as FeedState)),
    unread: z.boolean(),
    run_id: ID,
    search: z.string().max(200),
    from: z.string().max(40),
    to: z.string().max(40),
    limit: z.number().int().positive(),
    offset: z.number().int().nonnegative()
  })
  .partial()
  .strict()

const RULES = z.array(z.string().trim().min(1).max(2000)).max(50).default([])
const IDS = z.union([z.literal('all'), z.array(ID).max(1000)])

export function registerFeedIpc(): void {
  ipcMain.handle('feed:list', (_, filters: unknown) => feed.listFeed(FILTERS.parse(filters ?? {})))
  ipcMain.handle('feed:get', (_, id: unknown) => feed.getFeedItem(ID.parse(id)))
  ipcMain.handle('feed:counts', () => feed.countFeed())
  ipcMain.handle('feed:markRead', (_, ids: unknown, read: unknown) =>
    feed.markFeed(IDS.parse(ids), z.boolean().parse(read))
  )
  ipcMain.handle('feed:delete', (_, ids: unknown) =>
    feed.deleteFeed(z.array(ID).min(1).max(1000).parse(ids))
  )
  ipcMain.handle('feed:answer', (_, id: unknown, answer: unknown, rules: unknown) =>
    feed.answerFeed(ID.parse(id), z.string().parse(answer), RULES.parse(rules))
  )
}
