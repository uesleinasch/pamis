import fs from 'fs'

export function writeJsonAtomic(file: string, value: unknown): void {
  const staging = `${file}.${process.pid}.tmp`
  fs.writeFileSync(staging, JSON.stringify(value, null, 2), { encoding: 'utf-8', mode: 0o600 })
  fs.renameSync(staging, file)
}

function parseObject(text: string): object | null {
  try {
    const parsed: unknown = JSON.parse(text)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function readJsonConfig<T extends object>(file: string): T {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf-8')
  } catch {
    return {} as T
  }
  const parsed = parseObject(text)
  if (parsed) return parsed as T
  console.error(`[config] ${file} inválido; guardado como .corrupt-* e lido como vazio`)
  try {
    fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
  } catch (error) {
    console.error('[config] não foi possível isolar o arquivo inválido:', error)
  }
  return {} as T
}
