export const HIDDEN_FLAG = '--hidden'

export function shouldStartHidden(argv: readonly string[]): boolean {
  return argv.includes(HIDDEN_FLAG)
}

export const QUICK_CAPTURE_FLAG = '--quick-capture'

export function wantsQuickCapture(argv: readonly string[]): boolean {
  return argv.includes(QUICK_CAPTURE_FLAG)
}

export type SecondInstanceAction = 'capture' | 'reveal' | 'none'

export function secondInstanceAction(argv: readonly string[]): SecondInstanceAction {
  if (wantsQuickCapture(argv)) return 'capture'
  return shouldStartHidden(argv) ? 'none' : 'reveal'
}
