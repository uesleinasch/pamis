export const TERMINAL_SHELL_KEY = 'terminal.shell'
export const TERMINAL_AUTO_TIMER_KEY = 'terminal.autoTimer'
export const TERMINAL_HEIGHT_KEY = 'terminal.height'
export const TERMINAL_ZOOM_KEY = 'pamis:terminalZoom'

export const TERMINAL_ZOOM_MIN = 70
export const TERMINAL_ZOOM_MAX = 200
export const TERMINAL_ZOOM_STEP = 10

export function clampTerminalZoom(zoom: number): number {
  const stepped = Math.round(zoom / TERMINAL_ZOOM_STEP) * TERMINAL_ZOOM_STEP
  return Math.min(Math.max(stepped, TERMINAL_ZOOM_MIN), TERMINAL_ZOOM_MAX)
}

function read<T>(key: string, fallback: T): T {
  try {
    const stored = window.localStorage.getItem(key)
    return stored !== null ? (JSON.parse(stored) as T) : fallback
  } catch {
    return fallback
  }
}

export const readTerminalShell = (): string => read(TERMINAL_SHELL_KEY, '')
export const readTerminalAutoTimer = (): boolean => read(TERMINAL_AUTO_TIMER_KEY, true)
