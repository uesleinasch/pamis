import { createWriteStream, type WriteStream } from 'node:fs'
import { open } from 'node:fs/promises'

export const STEP_LOG_TAIL_BYTES = 2 * 1024 * 1024

export function openStepLog(path: string): WriteStream {
  const log = createWriteStream(path, { flags: 'a' })
  log.on('error', (err) =>
    console.error('[workflows] falha ao gravar o log do passo:', err.message)
  )
  return log
}

export async function readStepLogTail(
  path: string,
  maxBytes: number = STEP_LOG_TAIL_BYTES
): Promise<string | null> {
  try {
    const file = await open(path, 'r')
    try {
      const { size } = await file.stat()
      const start = Math.max(0, size - maxBytes)
      const { buffer, bytesRead } = await file.read(
        Buffer.alloc(size - start),
        0,
        size - start,
        start
      )
      const text = buffer.subarray(0, bytesRead).toString('utf8')
      return start === 0 ? text : text.slice(text.indexOf('\n') + 1)
    } finally {
      await file.close()
    }
  } catch {
    return null
  }
}
