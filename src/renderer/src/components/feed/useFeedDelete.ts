import { App } from 'antd'
import { isFeedDeletable } from '@shared/feed'
import type { FeedItem } from '@shared/types'
import { feedDeleteConfirm, feedDeleteResult } from '@renderer/lib/feedView'

export function useFeedDelete(): (items: FeedItem[], onDone?: () => void) => void {
  const { message, modal } = App.useApp()
  return (items, onDone) => {
    const ids = items.filter(isFeedDeletable).map((item) => item.id)
    if (!ids.length) return
    modal.confirm({
      ...feedDeleteConfirm(items.length, ids.length),
      okText: 'Apagar',
      okButtonProps: { danger: true },
      cancelText: 'Cancelar',
      onOk: async () => {
        try {
          const deleted = await window.api.deleteFeedItems(ids)
          const result = feedDeleteResult(items.length, deleted)
          if (result.type === 'success') message.success(result.text)
          else message.warning({ content: result.text, duration: 6 })
          onDone?.()
        } catch {
          message.error('Não deu para apagar. Tente de novo.')
        }
      }
    })
  }
}
