export function isNotionResourceGone(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'object_not_found' || code === 'unauthorized'
}
