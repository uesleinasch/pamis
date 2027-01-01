const SEPARATORS = new Set([';', '&', '\n', '(', ')', '`'])
const PREFIX_WORDS = new Set(['!', '{', 'if', 'then', 'elif', 'else', 'do', 'while', 'until'])
const WRAPPERS = new Map<string, string[]>([
  ['sudo', ['-u', '-g', '-U', '-C', '-D', '-h', '-p', '-r', '-t', '-T', '--user', '--group']],
  ['doas', ['-u', '-C']],
  ['env', ['-u', '--unset', '-C', '--chdir']],
  ['command', []],
  ['builtin', []],
  ['exec', ['-a']],
  ['nohup', []],
  ['time', ['-f', '--format', '-o', '--output']],
  ['nice', ['-n', '--adjustment']],
  ['ionice', ['-c', '-n', '-p', '-P', '-u', '--class', '--classdata']],
  ['timeout', ['-s', '--signal', '-k', '--kill-after']],
  ['stdbuf', ['-i', '-o', '-e']],
  ['setsid', []],
  ['xargs', ['-a', '-d', '-E', '-I', '-L', '-n', '-P', '-s', '--arg-file', '--delimiter']],
  ['rtk', []],
  ['pamis-check', []]
])
const RTK_PASSTHROUGH = new Set(['proxy', 'bypass', 'err', 'test', 'summary'])
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir'])
export const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])
const BROAD_PATH = /^(\.|\.\/|\.\.|\.\.\/|\*|:\/.*|:\(top\).*)$/
const ASSIGNMENT = /^([A-Za-z_]\w*)=(.*)$/s

type Command = { words: string[]; piped: boolean }
export type Vars = Map<string, string>

export function splitCommands(text: string): Command[] {
  const commands: Command[] = []
  let words: string[] = []
  let word: string | null = null
  let quote: '"' | "'" | null = null
  let piped = false
  const endWord = (): void => {
    if (word !== null) words.push(word)
    word = null
  }
  const endCommand = (): void => {
    endWord()
    if (words.length) {
      commands.push({ words, piped })
      piped = false
    }
    words = []
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote === "'") {
      if (c === "'") quote = null
      else word += c
    } else if (quote === '"') {
      if (c === '"') quote = null
      else if (c === '\\' && i + 1 < text.length) word += text[++i]
      else word += c
    } else if (c === "'" || c === '"') {
      quote = c
      word ??= ''
    } else if (c === '\\' && i + 1 < text.length) {
      word = (word ?? '') + text[++i]
    } else if (c === '$' && text[i + 1] === '(') {
      endCommand()
      i++
    } else if (c === '|') {
      endCommand()
      if (text[i + 1] === '|') i++
      else piped = true
    } else if (SEPARATORS.has(c)) {
      endCommand()
    } else if (/\s/.test(c)) {
      endWord()
    } else {
      word = (word ?? '') + c
    }
  }
  endCommand()
  return commands
}

const substitutions = (text: string): string[] =>
  [...text.matchAll(/\$\(([^()]*)\)|`([^`]*)`/g)].map((m) => m[1] ?? m[2])

export const shortFlags = (arg: string): string => (/^-[A-Za-z]+$/.test(arg) ? arg.slice(1) : '')

export const basename = (word: string): string => word.split('/').pop() ?? word

export function unwrap(words: string[], vars: Vars): string[] {
  let i = 0
  while (i < words.length) {
    const assignment = ASSIGNMENT.exec(words[i])
    const wrapper = WRAPPERS.get(basename(words[i]))
    if (assignment) {
      vars.set(assignment[1], assignment[2])
      i++
    } else if (PREFIX_WORDS.has(words[i])) i++
    else if (wrapper) {
      const name = basename(words[i++])
      while (i < words.length && words[i].startsWith('-')) {
        if (words[i] === '--') {
          i++
          break
        }
        i += wrapper.includes(words[i]) ? 2 : 1
      }
      if (name === 'timeout') i++
      if (name === 'rtk' && RTK_PASSTHROUGH.has(words[i])) i++
    } else break
  }
  const rest = words.slice(i)
  const variable = /^\$\{?(\w+)\}?$/.exec(rest[0] ?? '')?.[1]
  if (variable && vars.has(variable)) {
    const value = (vars.get(variable) ?? '').split(/\s+/).filter(Boolean)
    return unwrap([...value, ...rest.slice(1)], new Map([...vars].filter(([k]) => k !== variable)))
  }
  if (rest.length) rest[0] = basename(rest[0])
  return rest
}

export function gitArgs(words: string[]): string[] {
  let i = 1
  while (i < words.length && words[i].startsWith('-')) {
    i += GIT_OPTIONS_WITH_VALUE.has(words[i]) ? 2 : 1
  }
  return words.slice(i)
}

function dangerousGit(words: string[]): string | null {
  const [sub, ...args] = gitArgs(words)
  const has = (...flags: string[]): boolean => args.some((a) => flags.includes(a))
  const hasShort = (letter: string): boolean => args.some((a) => shortFlags(a).includes(letter))
  const positional = args.filter((a) => !a.startsWith('-'))
  switch (sub) {
    case 'push':
      if (has('--force', '--force-if-includes') || hasShort('f')) return 'git push --force'
      if (args.some((a) => a.startsWith('--force-with-lease'))) return 'git push --force-with-lease'
      if (positional.some((a) => a.startsWith('+'))) return 'git push +ref'
      if (has('--delete') || hasShort('d') || positional.some((a) => a.startsWith(':')))
        return 'git push --delete'
      if (has('--mirror', '--prune')) return 'git push --mirror/--prune'
      return null
    case 'reset':
      return has('--hard') ? 'git reset --hard' : null
    case 'clean':
      return has('--dry-run') || hasShort('n') ? null : 'git clean'
    case 'branch':
      if (hasShort('D')) return 'git branch -D'
      return (has('--delete') || hasShort('d')) && (has('--force') || hasShort('f'))
        ? 'git branch -D'
        : null
    case 'checkout': {
      if (has('--force') || hasShort('f')) return 'git checkout --force'
      const paths = args.includes('--') ? args.slice(args.indexOf('--') + 1) : positional
      return paths.some((a) => BROAD_PATH.test(a)) ? 'git checkout -- .' : null
    }
    case 'restore': {
      const onlyStaged = (has('--staged') || hasShort('S')) && !(has('--worktree') || hasShort('W'))
      return !onlyStaged && positional.some((a) => BROAD_PATH.test(a)) ? 'git restore .' : null
    }
    case 'stash':
      return positional[0] === 'drop' || positional[0] === 'clear'
        ? `git stash ${positional[0]}`
        : null
    default:
      return null
  }
}

export function dangerousWords(
  raw: string[],
  depth: number,
  vars: Vars,
  piped = false
): string | null {
  const words = unwrap(raw, vars)
  const [name, ...args] = words
  if (!name) return null
  if (name === 'git') return dangerousGit(words)
  if (name === 'rm') {
    const recursive = args.some(
      (a) => a === '--recursive' || /[rR]/.test(shortFlags(a)) || a === '--no-preserve-root'
    )
    return recursive ? 'rm -r' : null
  }
  if (name === 'find') {
    if (args.includes('-delete')) return 'find -delete'
    for (const [i, arg] of args.entries()) {
      if (!FIND_EXEC.has(arg)) continue
      const end = args.findIndex((a, j) => j > i && (a === ';' || a === '+'))
      const found = dangerousWords(args.slice(i + 1, end < 0 ? undefined : end), depth, vars)
      if (found) return found
    }
    return null
  }
  if (name === 'eval') return check(args.join(' '), depth + 1)
  if (SHELLS.has(name)) {
    const flag = args.findIndex((a) => shortFlags(a).includes('c'))
    if (flag >= 0) return args[flag + 1] ? check(args[flag + 1], depth + 1) : null
    const here = args.findIndex((a) => a.startsWith('<<<'))
    if (here >= 0) return check(args[here].slice(3) || (args[here + 1] ?? ''), depth + 1)
    return piped ? 'pipe para shell' : null
  }
  return null
}

function check(text: string, depth: number): string | null {
  if (depth > 4) return null
  for (const inner of substitutions(text)) {
    const found = check(inner, depth + 1)
    if (found) return found
  }
  const vars: Vars = new Map()
  for (const { words, piped } of splitCommands(text)) {
    const found = dangerousWords(words, depth, vars, piped)
    if (found) return found
  }
  return null
}

/** Rótulo do primeiro comando destrutivo do texto (git, rm -r, find -delete/-exec, pipe para shell), ou null. */
export const dangerousCommand = (command: string): string | null => check(command, 0)

export function commandGuardOutput(command: unknown): string {
  const label = typeof command === 'string' ? dangerousCommand(command) : null
  if (!label) return ''
  return JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason: `${label} apaga ou reescreve dados: só roda com a permissão do usuário na Pamis.`
    }
  })
}

export const startCommandError = (command: string): string | null => {
  const label = dangerousCommand(command)
  return label
    ? `O comando inicial tem ${label}, que apaga ou reescreve dados: configure pela tela da task, não pelo MCP.`
    : null
}
