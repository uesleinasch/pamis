export async function rpc(url, authorization, method, params, signal) {
  const res = await fetch(url, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: authorization
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  })
  const body = await res.text()
  if (!res.ok) throw new Error(`MCP ${method}: HTTP ${res.status} ${body}`)
  const messages = res.headers.get('content-type')?.includes('text/event-stream')
    ? body
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => JSON.parse(line.slice(5)))
    : [JSON.parse(body)]
  const reply = messages.find((m) => m.id === 1)
  if (!reply?.result) throw new Error(`MCP ${method}: ${JSON.stringify(reply?.error ?? body)}`)
  return reply.result
}

export async function callTool(url, authorization, name, args, signal) {
  const result = await rpc(url, authorization, 'tools/call', { name, arguments: args }, signal)
  const text = result.content?.[0]?.text ?? ''
  if (result.isError) throw new Error(`MCP ${name}: ${text}`)
  return JSON.parse(text)
}
