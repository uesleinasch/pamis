import { useCallback, useState } from 'react'
import { App } from 'antd'
import { errorMessage } from '@renderer/components/settings/settingsStatus'
import { createSaveTracker, type SaveState } from './editorSync'

export type { SaveState }

export interface UseSaveState {
  state: SaveState
  markDirty: () => void
  markSaved: () => void
  track: (write: Promise<unknown>) => Promise<boolean>
}

export function useSaveState(): UseSaveState {
  const { message } = App.useApp()
  const [state, setState] = useState<SaveState>('saved')
  const [tracker] = useState(() => createSaveTracker(setState))
  const track = useCallback(
    async (write: Promise<unknown>) => {
      tracker.begin()
      try {
        await write
        tracker.end(true)
        return true
      } catch (error) {
        tracker.end(false)
        message.error(`Não consegui salvar: ${errorMessage(error)}`)
        return false
      }
    },
    [message, tracker]
  )
  return { state, markDirty: tracker.edit, markSaved: tracker.reset, track }
}
