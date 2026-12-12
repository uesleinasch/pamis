export function dependencyRefusal(
  dependenciesOf: (taskId: number) => number[],
  taskId: number,
  dependsOnId: number
): string | null {
  if (taskId === dependsOnId) return 'Uma tarefa não pode depender dela mesma.'
  const seen = new Set<number>()
  const queue = [dependsOnId]
  while (queue.length > 0) {
    const id = queue.pop()!
    if (id === taskId) {
      return `A tarefa #${dependsOnId} já depende da #${taskId}; isso criaria um ciclo.`
    }
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(...dependenciesOf(id))
  }
  return null
}
