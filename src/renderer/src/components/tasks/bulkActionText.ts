export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

export function runsCancelNotice(runs: number): string {
  if (runs === 0) return ''
  return ` ${plural(runs, 'execução de workflow ainda não encerrada é cancelada', 'execuções de workflow ainda não encerradas são canceladas')}.`
}

export function deleteTaskNotice(runs: number): string {
  return `Apaga a tarefa, as sessões, as notas e o desenho. No Notion e no Google também, se estiverem ligados.${runsCancelNotice(runs)}`
}

export function todayToggle(
  items: { scheduled_date?: string | null }[],
  today: string
): { date: string | null; success: string } {
  const add = items.some((item) => item.scheduled_date !== today)
  return add
    ? { date: today, success: 'No plano de hoje' }
    : { date: null, success: 'Fora do plano de hoje' }
}
