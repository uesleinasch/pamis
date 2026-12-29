export const LIST_MAX_CHARS = 20_000

export function capList<T>(items: T[], maxChars = Infinity): T[] {
  let used = 0
  const cut = items.findIndex((item, index) => {
    used += JSON.stringify(item).length + 1
    return index > 0 && used > maxChars
  })
  return cut === -1 ? items : items.slice(0, cut)
}
