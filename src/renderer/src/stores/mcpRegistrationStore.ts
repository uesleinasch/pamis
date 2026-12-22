import { create } from 'zustand'
import type { McpMigrationState } from '@renderer/components/shell/BrandNoticeModal'

type RegistrationState = 'desconhecido' | 'nenhum' | McpMigrationState

interface McpRegistrationStore {
  state: RegistrationState
  legacy: string[]
  error: string | null
  check: () => Promise<void>
  migrate: () => Promise<boolean>
}

export const useMcpRegistrationStore = create<McpRegistrationStore>((set, get) => ({
  state: 'desconhecido',
  legacy: [],
  error: null,
  check: async () => {
    const before = get().state
    if (before === 'migrando' || before === 'migrado' || before === 'erro') return
    const legacy = await window.api.mcpLegacyRegistration().catch(() => [])
    if (get().state !== before) return
    set({ legacy, state: legacy.length ? 'antigo' : 'nenhum' })
  },
  migrate: async () => {
    set({ state: 'migrando' })
    const result = await window.api
      .mcpMigrateRegistration()
      .catch((error: unknown) => ({ ok: false as const, error: String(error) }))
    set(result.ok ? { state: 'migrado', error: null } : { state: 'erro', error: result.error })
    return result.ok
  }
}))
