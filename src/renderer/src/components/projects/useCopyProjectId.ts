import { useCallback } from 'react'
import { App } from 'antd'

export function useCopyProjectId(): (id: number) => Promise<void> {
  const { message } = App.useApp()
  return useCallback(
    async (id) => {
      try {
        await navigator.clipboard.writeText(String(id))
        message.success(`#${id} copiado`)
      } catch {
        message.error('Não foi possível copiar o número')
      }
    },
    [message]
  )
}
