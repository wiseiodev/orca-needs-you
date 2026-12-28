// A model on loopback that asks for one tool call and then ends the turn. No account, no network, no cost.
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:http'

const sse = (response, events) => {
  response.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const event of events) response.write(`${event.type ? `event: ${event.type}\n` : ''}data: ${JSON.stringify(event)}\n\n`)
  response.end()
}
const textOf = (value) => (typeof value === 'string' ? value : JSON.stringify(value))

function anthropic(body, call, onResult) {
  const last = body.messages?.at(-1)?.content
  const result = Array.isArray(last) ? last.find((part) => part.type === 'tool_result') : undefined
  const name = body.tools?.find((tool) => tool.name.endsWith(call.tool))?.name
  if (result) onResult(textOf(result.content))
  call.onUser?.(textOf(last))
  const asked = body.messages?.some((message) => message.role === 'assistant')
  const useTool = !result && !asked && name
  const block = useTool ? { type: 'tool_use', id: 'toolu_proof', name, input: {} } : { type: 'text', text: '' }
  const delta = useTool ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input) } : { type: 'text_delta', text: 'done' }
  return [
    { type: 'message_start', message: { id: 'msg_proof', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: block },
    { type: 'content_block_delta', index: 0, delta },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: useTool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' }
  ]
}

function openai(body, call, onResult) {
  const result = body.input?.findLast?.((item) => item.type === 'function_call_output')
  if (result) onResult(textOf(result.output))
  const space = body.tools?.find((tool) => tool.type === 'namespace' && tool.tools?.some((inner) => inner.name === call.tool))
  const plain = body.tools?.find((tool) => tool.name?.endsWith(`__${call.tool}`))
  const item = !result && (space || plain)
    ? { type: 'function_call', id: 'fc_proof', call_id: 'call_proof', arguments: JSON.stringify(call.input), ...(space ? { namespace: space.name, name: call.tool } : { name: plain.name }) }
    : { type: 'message', id: 'msg_proof', role: 'assistant', content: [{ type: 'output_text', text: 'done' }] }
  return [
    { type: 'response.created', response: { id: 'resp_proof' } },
    { type: 'response.output_item.done', output_index: 0, item },
    { type: 'response.completed', response: { id: 'resp_proof', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } }
  ]
}

// Antigravity can hand out a server's tools behind one `call_mcp_tool`.
function gemini(body, call, onResult) {
  const result = body.contents?.at(-1)?.parts?.find((part) => part.functionResponse)?.functionResponse
  const declared = body.tools?.flatMap((tool) => tool.functionDeclarations ?? []) ?? []
  const own = declared.find((tool) => tool.name.endsWith(`_${call.tool}`))
  const generic = declared.find((tool) => tool.name === 'call_mcp_tool')
  if (result) onResult(textOf(result.response))
  const args = own ? call.input : { ServerName: 'probe', ToolName: call.tool, Arguments: call.input }
  const part = !result && (own || generic) ? { functionCall: { id: 'call_proof', name: (own ?? generic).name, args } } : { text: 'done' }
  return [{ candidates: [{ index: 0, content: { role: 'model', parts: [part] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }]
}

export async function mockModel(call, onResult) {
  const server = createServer(async (request, response) => {
    let text = ''
    for await (const chunk of request) text += chunk
    const body = text ? JSON.parse(text) : {}
    if (process.env.PROOF_REQUESTS) appendFileSync(process.env.PROOF_REQUESTS, `${request.method} ${request.url} ${text}\n`)
    if (request.method !== 'POST') return response.writeHead(404).end('{}')
    if (request.url.includes('count_tokens')) return response.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":1}')
    if (request.url.includes('/messages')) return sse(response, anthropic(body, call, onResult))
    if (request.url.includes('/responses')) return sse(response, openai(body, call, onResult))
    if (request.url.includes('streamGenerateContent')) return sse(response, gemini(body, call, onResult))
    if (request.url.includes('generateContent')) return response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(gemini(body, call, onResult)[0]))
    response.writeHead(404).end('{}')
  })
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready))
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() }
}
