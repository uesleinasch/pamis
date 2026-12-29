export type RemoteAction = 'ignore' | 'reload' | 'conflict'

export const SENT_MEMORY = 10

export function remoteAction(
  remote: string,
  base: string | null,
  sent: readonly string[],
  dirty: boolean
): RemoteAction {
  if (remote === base || sent.includes(remote)) return 'ignore'
  return dirty ? 'conflict' : 'reload'
}

export function rememberSent(sent: readonly string[], notes: string): string[] {
  return [...sent.filter((s) => s !== notes), notes].slice(-SENT_MEMORY)
}
