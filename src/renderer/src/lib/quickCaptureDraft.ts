export const QUICK_CAPTURE_DRAFT_KEY = 'pamis:quickCaptureDraft'

type DraftStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export function readDraft(storage: DraftStorage): string {
  try {
    return storage.getItem(QUICK_CAPTURE_DRAFT_KEY) ?? ''
  } catch {
    return ''
  }
}

export function saveDraft(storage: DraftStorage, text: string): void {
  try {
    if (text.trim()) storage.setItem(QUICK_CAPTURE_DRAFT_KEY, text)
    else storage.removeItem(QUICK_CAPTURE_DRAFT_KEY)
  } catch {
    return
  }
}
