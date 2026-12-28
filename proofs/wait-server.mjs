// A stdio MCP server for the wait proof. Its one tool answers after `seconds`.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

const started = Date.now()
const log = (event, detail = {}) =>
  appendFileSync(process.env.PROOF_LOG, `${JSON.stringify({ at: Date.now() - started, event, ...detail })}\n`)
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)

log('start', { cwd: process.cwd(), marker: process.env.ORCA_TERMINAL_HANDLE ?? null, named: process.env.PROOF_NAMED ?? null })

const tool = {
  name: 'wait',
  description: 'Waits, then answers.',
  _meta: { 'anthropic/alwaysLoad': true },
  inputSchema: { type: 'object', properties: { seconds: { type: 'number' } }, required: ['seconds'] }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (method === 'initialize') {
    log(method, { client: params.clientInfo, capabilities: params.capabilities })
    send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'probe', version: '1.0.0' } } })
  } else if (method === 'tools/list') send({ id, result: { tools: [tool] } })
  else if (method === 'tools/call') {
    log('call', { meta: params._meta ?? null })
    const { seconds } = params.arguments
    const token = params._meta?.progressToken
    const beat = token !== undefined && process.env.PROOF_PROGRESS === '1'
      ? setInterval(() => send({ method: 'notifications/progress', params: { progressToken: token, progress: Date.now() - started } }), 10_000)
      : null
    setTimeout(() => {
      clearInterval(beat)
      log('answer')
      send({ id, result: { content: [{ type: 'text', text: `waited ${seconds} s` }] } })
    }, seconds * 1000)
  } else if (method === 'notifications/cancelled') log('cancelled', { reason: params?.reason ?? null })
  else if (id !== undefined) send({ id, error: { code: -32601, message: 'unknown method' } })
}).on('close', () => { log('closed'); process.exit(0) })
