export const BRAND_NOTICE_KEY = 'pamis:brandNoticeSeen'

export function hasStoredPrefs(storage: Pick<Storage, 'length' | 'key'>): boolean {
  for (let i = 0; i < storage.length; i++) {
    if (storage.key(i) !== BRAND_NOTICE_KEY) return true
  }
  return false
}
