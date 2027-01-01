import { commandGuardOutput } from '../shared/dangerousCommand'

// Hook PreToolUse e PreSkillShellCommand do passo: entrada inválida sai com erro, e o onFailure "block" recusa o comando.
let raw = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => (raw += chunk))
process.stdin.on('end', () => {
  process.stdout.write(commandGuardOutput(JSON.parse(raw)?.tool_input?.command))
})
