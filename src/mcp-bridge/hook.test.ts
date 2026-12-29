import { describe, expect, it } from 'vitest'
import { hookEvent } from './hook'

const COMMON = { session_id: 's1', cwd: '/repo', transcript_path: '/t', prompt: 'segredo' }

describe('hookEvent', () => {
  it('de uma ferramenta de arquivo manda só o caminho, mesmo com entrada enorme', () => {
    const secret = 'segredo'.repeat(1_000_000)
    const event = hookEvent(
      JSON.stringify({
        ...COMMON,
        hook_event_name: 'PostToolUse',
        agent_id: 'a1',
        agent_type: 'Explore',
        tool_name: 'Edit',
        tool_input: { file_path: '/repo/a.ts', old_string: secret, new_string: secret },
        tool_response: { originalFile: secret }
      })
    )!
    expect(JSON.parse(JSON.stringify(event.payload))).toEqual({
      hook_event_name: 'PostToolUse',
      session_id: 's1',
      cwd: '/repo',
      agent_id: 'a1',
      agent_type: 'Explore',
      tool_name: 'Edit',
      file_path: '/repo/a.ts'
    })
    expect(event.deadlineMs).toBe(500)
  })

  it('o caderno usa notebook_path; ferramenta fora da lista não gera pedido', () => {
    const tool = (tool_name: string, tool_input: unknown): ReturnType<typeof hookEvent> =>
      hookEvent(
        JSON.stringify({ ...COMMON, hook_event_name: 'PostToolUse', tool_name, tool_input })
      )
    expect(tool('NotebookEdit', { notebook_path: '/repo/a.ipynb' })!.payload.file_path).toBe(
      '/repo/a.ipynb'
    )
    expect(tool('Bash', { command: 'ls' })).toBeNull()
  })

  it('os eventos de sessão e subagente seguem iguais, com o prazo deles', () => {
    const start = { hook_event_name: 'SessionStart', source: 'compact' }
    const event = hookEvent(JSON.stringify({ ...COMMON, ...start }))!
    expect(event.payload).toMatchObject({ ...start, session_id: 's1', cwd: '/repo' })
    expect(event.payload).not.toHaveProperty('prompt')
    expect(event.deadlineMs).toBe(1_800)
  })
})
