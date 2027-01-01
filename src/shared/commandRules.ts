const KEYWORDS = new Set(
  '! { } if then elif else fi for while until do done case esac function select'.split(' ')
)
/** Comando que executa outro, código ou apaga: a sugestão é o texto exato, nunca com curinga. */
const EXACT_ONLY = new Set(
  'sudo doas env exec eval command builtin nohup time nice timeout xargs sh bash zsh dash ksh fish source . python python2 python3 node deno bun perl ruby php awk rm mv dd chmod chown kill pkill ssh rtk pamis-check'.split(
    ' '
  )
)
const WITH_SUBCOMMAND = new Map([
  ['git', 1],
  ['npm', 1],
  ['npx', 1],
  ['pnpm', 1],
  ['yarn', 1],
  ['cargo', 1],
  ['go', 1],
  ['uv', 1],
  ['uvx', 1],
  ['make', 1],
  ['systemctl', 1],
  ['docker', 1],
  ['gh', 2]
])
const HARMLESS_REDIRECT = /^(?:\d?>&\d|&?\d?>{1,2}\s*\/dev\/null)(?=[\s;|&]|$)/
const PLAIN_WORD = /^[A-Za-z0-9][\w.:@/-]*$/

/**
 * As partes de um comando composto, ou null quando o texto tem algo que uma regra por parte não
 * descreve (substituição, `$'…'`, subshell, laço, heredoc, segundo plano, escrita em arquivo).
 */
export function commandParts(text: string): string[] | null {
  const parts: string[] = []
  let part = ''
  let quote = ''
  const end = (): void => {
    if (part.trim()) parts.push(part.trim())
    part = ''
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (
      quote !== "'" &&
      (c === '`' ||
        (c === '$' && text[i + 1] === '(') ||
        (!quote && c === '$' && text[i + 1] === "'"))
    )
      return null
    if (quote) {
      if (c === '\\' && quote === '"') part += c + (text[++i] ?? '')
      else {
        if (c === quote) quote = ''
        part += c
      }
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      part += c
    } else if (c === '\\') part += c + (text[++i] ?? '')
    else if (/[\d&>]/.test(c) && (i === 0 || /\s/.test(text[i - 1]))) {
      const redirect = HARMLESS_REDIRECT.exec(text.slice(i))
      if (redirect) i += redirect[0].length - 1
      else if (c === '>') return null
      else if (c === '&') {
        if (text[i + 1] !== '&') return null
        end()
        i++
      } else part += c
    } else if (c === '&') {
      if (text[i + 1] !== '&') return null
      end()
      i++
    } else if (c === '|') {
      if (text[i + 1] === '&') return null
      end()
      if (text[i + 1] === '|') i++
    } else if (c === ';' || c === '\n') end()
    else if ('<>()#'.includes(c)) return null
    else part += c
  }
  if (quote) return null
  end()
  if (parts.some((p) => KEYWORDS.has(p.split(/\s+/)[0]) || /^\w+=/.test(p))) return null
  return parts.length ? parts : null
}

function suggestion(part: string): string {
  const words = part.split(/\s+/)
  if (EXACT_ONLY.has(words[0].split('/').pop() ?? '')) return part
  const subs = WITH_SUBCOMMAND.get(words[0]) ?? 0
  const count = 1 + subs + (/^(npm|pnpm|yarn)$/.test(words[0]) && words[1] === 'run' ? 1 : 0)
  const head = words.slice(0, count)
  if (head.length < count || !head.every((w) => PLAIN_WORD.test(w))) return part
  return `${head.join(' ')} *`
}

/** Uma regra sugerida por parte; vazio quando regra por parte não serve para o comando. */
export const suggestedCommands = (command: string): string[] => [
  ...new Set((commandParts(command) ?? []).map(suggestion))
]

function matches(rule: string, part: string): boolean {
  const pattern = rule.replace(/:\*$/, ' *')
  if (pattern.endsWith(' *') && part === pattern.slice(0, -2)) return true
  const source = pattern
    .split('*')
    .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${source}$`, 's').test(part)
}

const bashPattern = (rule: string): string | null =>
  rule === 'Bash' ? '*' : (/^Bash\((.+)\)$/s.exec(rule)?.[1] ?? null)

/** Toda parte precisa de uma regra, como no Claude Code. Quem chama já descartou o destrutivo. */
export function commandAllowed(command: string, rules: string[]): boolean {
  const patterns = rules.flatMap((rule) => bashPattern(rule) ?? [])
  if (patterns.includes('*') || patterns.includes(command.trim())) return true
  const parts = commandParts(command)
  return !!parts && parts.every((part) => patterns.some((rule) => matches(rule, part)))
}

/** `git log *` digitado sem o nome da ferramenta vira `Bash(git log *)`. */
export function asToolRule(text: string): string {
  const value = text.trim()
  return /^[a-z.~/]/.test(value) && !value.startsWith('mcp__') ? `Bash(${value})` : value
}
