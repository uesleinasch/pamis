const KEY = 'ticktask:teamIntakeConfirmed'

type Store = Pick<Storage, 'getItem' | 'setItem'>

const browserStore = (): Store | null => (typeof localStorage === 'undefined' ? null : localStorage)

function read(store: Store | null): number[] {
  try {
    const parsed: unknown = JSON.parse(store?.getItem(KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id): id is number => Number.isInteger(id)) : []
  } catch {
    return []
  }
}

export function isTeamConfirmed(teamId: number, store = browserStore()): boolean {
  return read(store).includes(teamId)
}

export function markTeamConfirmed(teamId: number, store = browserStore()): void {
  const ids = read(store)
  if (ids.includes(teamId)) return
  try {
    store?.setItem(KEY, JSON.stringify([...ids, teamId]))
  } catch (error) {
    console.error('Falha ao guardar a confirmação do time:', error)
  }
}
