function isAncestor(
  parentOf: (taskId: number) => number | null | undefined,
  ancestorId: number,
  taskId: number
): boolean {
  const seen = new Set<number>()
  for (let id = parentOf(taskId); id && !seen.has(id); id = parentOf(id)) {
    if (id === ancestorId) return true
    seen.add(id)
  }
  return false
}

export function dependencyRefusal(
  dependenciesOf: (taskId: number) => number[],
  parentOf: (taskId: number) => number | null | undefined,
  taskId: number,
  dependsOnId: number
): string | null {
  if (taskId === dependsOnId) return 'Uma tarefa não pode depender dela mesma.'
  if (isAncestor(parentOf, taskId, dependsOnId) || isAncestor(parentOf, dependsOnId, taskId)) {
    return 'Tarefa pai e subtarefa não podem depender uma da outra.'
  }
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
