import { notFoundAsNull } from '@renderer/components/workflow/editorSync'
import { useLiveLoad, type LiveLoad } from './useLiveLoad'

export function useCatalogItem<T>(
  id: number | null,
  get: (id: number) => Promise<T>,
  what: string
): LiveLoad<T | null> {
  return useLiveLoad(id === null ? null : String(id), () => notFoundAsNull(get(id as number)), {
    what,
    on: { workflows: true }
  })
}
