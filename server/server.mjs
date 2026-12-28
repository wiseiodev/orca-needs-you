// The ask tool. Orca starts one of these for each agent, and it talks to the Needs You worker over a local socket.
// It is a stdio MCP server in plain Node, without dependencies.
import { randomBytes } from 'node:crypto'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const SOCKET = join(homedir(), '.orca', 'needs-you', 'worker.sock')
const MINUTE = 60_000
// How long a call may stay open, by the name that the agent gives itself. Each is below the agent's own limit, as
// proofs/agent-wait.mjs measured it: Codex 300 s and Antigravity 180 s. An unknown agent gets less than the usual 60 s.
const HOLD = { 'claude-code': 25 * MINUTE, opencode: 25 * MINUTE, 'codex-mcp-client': 285_000, 'antigravity-client': 170_000 }
const HOLD_UNKNOWN = 50_000
const BEAT = 10_000
const RECONNECT = 5_000
const MAX_BYTES = 32_000

const text = (description) => ({ type: 'string', description })
const list = (description, items) => ({ type: 'array', description, items })
const evidence = list('What proves it. Give a short label and one of the other fields.', {
  type: 'object',
  properties: {
    label: text('What this shows, in a few words.'),
    path: text('A file, relative to the workspace.'),
    line: { type: 'integer', description: 'The line in that file.' },
    url: text('A web page.'),
    image: text('A picture file (PNG, JPEG, GIF, WebP or SVG) in the workspace, for example a screenshot.'),
    code: text('The exact lines that matter.')
  },
  required: ['label']
})
const id = { id: text('The id that `ask` returned.') }

const ASK = `Ask the person one decision, on a screen they can answer in seconds. Use it for every question that needs a person, in place of a question in your reply. When another agent coordinates your work, ask that agent, not the person.

The person has several agents, comes back after some hours and has read nothing. This one question must be enough. So:
1. Read first. Never ask what the code, the docs or a safe, reversible choice can answer.
2. Recommend. Put the choice you would make first in each proposal. "Go" accepts every first choice.
3. Give each choice its result: what the person will see or lose. Write "Orders stop for 5 minutes", not "Runs the migration".
4. Ask everything for this task in one call, the proposal that changes the most first.

Set \`blocking\` to true when you cannot continue without the answer. The call then waits, and its result is the answer. When the result says that the question is still open, end your turn: the answer arrives as a message. Set it to false when you have other work: the call returns at once and the answer arrives later as a message.
"Reply" is not a go. Do only what the reply says.`

const TOOLS = [
  {
    name: 'ask',
    description: ASK,
    inputSchema: {
      type: 'object',
      properties: {
        task: text('What you work on, in one plain sentence.'),
        title: text('The decision, as one short question.'),
        recommended: text('One sentence: what happens when the person says "go".'),
        now: text('What is true today, as a person sees it.'),
        found: text('What you checked and what you found, with exact values. Markdown.'),
        waiting: text('What stands still until the answer comes, or that nothing does.'),
        blocking: { type: 'boolean', description: 'True when you cannot continue without the answer.' },
        proposals: list('Each decision, the one that changes the most first.', {
          type: 'object',
          properties: {
            text: text('The choice that you recommend, as one sentence.'),
            why: text('Why you recommend it.'),
            alternatives: list('Two to six choices. The first one is your recommendation.', {
              type: 'object',
              properties: {
                text: text('The choice in a few words, for example "Yes" or "Keep both files".'),
                result: text('What happens with this choice, as a person sees it.'),
                cost: text('What it costs or risks.')
              },
              required: ['text', 'result']
            }),
            multiple: { type: 'boolean', description: 'True when the person may pick more than one.' },
            evidence
          },
          required: ['text', 'alternatives']
        }),
        evidence,
        decisions: list('Small choices that you made alone.', { type: 'string' }),
        doneWhen: list('How you and the person will know that the task is done.', { type: 'string' })
      },
      required: ['task', 'title', 'recommended', 'now', 'blocking', 'proposals']
    }
  },
  {
    name: 'check',
    description: 'Read the answer to a question that you asked with `ask`. Use it after a restart or when you think an answer is there. Do not call it again and again: the answer arrives by itself.',
    inputSchema: { type: 'object', properties: id, required: ['id'] }
  },
  {
    name: 'withdraw',
    description: 'Take back a question that you asked with `ask`, because you no longer need the answer.',
    inputSchema: { type: 'object', properties: id, required: ['id'] }
  }
].map((tool) => ({ ...tool, _meta: { 'anthropic/alwaysLoad': true } }))

const INSTRUCTIONS = 'When you need a decision from the person, call `ask`. They see the questions of all their agents in one list, called Needs You, and do not read your terminal. Give the whole context in the call and recommend an answer. Do not ask for permission that you already have. When another agent coordinates your work, ask that agent instead: only the coordinator asks the person.'

/** Turns the input of `ask` into a question, or says exactly what to add. */
export function readAsk(input) {
  const problems = []
  const need = (value, where, what) => {
    if (typeof value === 'string' && value.trim()) return value.trim()
    problems.push(`\`${where}\`: ${what}`)
  }
  const optional = (value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined)
  const items = (value) => (Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : [])
  const strings = (value) => (Array.isArray(value) ? value.map(optional).filter(Boolean) : [])
  const proofs = (value, where) =>
    items(value).map((item, index) => clean({
      label: need(item.label, `${where}[${index}].label`, 'say in a few words what this shows.'),
      path: optional(item.path), line: Number.isInteger(item.line) ? item.line : undefined,
      url: optional(item.url), image: optional(item.image), code: optional(item.code)
    }))
  const clean = (object) =>
    Object.fromEntries(Object.entries(object).filter(([, value]) => value !== undefined && !(Array.isArray(value) && !value.length)))

  const content = clean({
    task: need(input.task, 'task', 'say what you work on, in one plain sentence.'),
    title: need(input.title, 'title', 'ask the decision as one short question.'),
    recommended: need(input.recommended, 'recommended', 'say in one sentence what happens when the person says "go".'),
    now: need(input.now, 'now', 'say what is true today, for a person who has read nothing.'),
    found: optional(input.found),
    waiting: input.blocking === true
      ? need(input.waiting, 'waiting', 'you set `blocking`, so say what stands still until the answer comes.')
      : optional(input.waiting),
    evidence: proofs(input.evidence, 'evidence'),
    decisions: strings(input.decisions),
    doneWhen: strings(input.doneWhen)
  })
  if (content.title?.length > 160) problems.push(`\`title\`: it has ${content.title.length} characters. Ask one short question and move the rest to \`now\` or \`found\`.`)
  if (typeof input.blocking !== 'boolean') problems.push('`blocking`: set true when you cannot continue without the answer, else false.')
  const proposals = items(input.proposals)
  if (!proposals.length) problems.push('`proposals`: add at least one, with your recommendation as its first alternative.')
  content.blocking = input.blocking
  content.proposals = proposals.map((proposal, index) => {
    const where = `proposals[${index}]`
    const alternatives = items(proposal.alternatives)
    if (alternatives.length < 2 || alternatives.length > 6) problems.push(`\`${where}.alternatives\`: give two to six choices, your recommendation first.`)
    return clean({
      n: index + 1,
      text: need(proposal.text, `${where}.text`, 'say the choice that you recommend, as one sentence.'),
      why: optional(proposal.why),
      multiple: proposal.multiple === true ? true : undefined,
      evidence: proofs(proposal.evidence, `${where}.evidence`),
      alternatives: alternatives.slice(0, 6).map((choice, at) => clean({
        id: 'abcdef'[at],
        text: need(choice.text, `${where}.alternatives[${at}].text`, 'name the choice in a few words.'),
        result: need(choice.result, `${where}.alternatives[${at}].result`, `say what happens with ${optional(choice.text) ? `"${choice.text.trim()}"` : 'this choice'}, as a person sees it.`),
        cost: optional(choice.cost)
      }))
    })
  })
  if (Buffer.byteLength(JSON.stringify(content)) > MAX_BYTES) problems.push('The question is too long. Keep what the person needs to decide, and give files as `path`.')
  return problems.length ? { problems } : { content }
}

class Refusal extends Error {}

/** The connection to the worker. It comes back by itself after a restart of Orca or of the plugin. */
class Worker {
  constructor(hello) {
    this.hello = hello
    this.calls = new Map()
    this.waiting = new Map()
    this.early = new Map()
    this.count = 0
  }

  async open() {
    this.opening ??= new Promise((resolve, reject) => {
      const socket = connect(SOCKET)
      socket.setEncoding('utf8')
      socket.once('connect', () => {
        this.socket = socket
        this.write(this.hello())
        createInterface({ input: socket }).on('line', (line) => this.hear(JSON.parse(line)))
        resolve()
      })
      socket.once('error', reject)
      socket.once('close', () => {
        this.opening = this.socket = undefined
        for (const { reject: drop } of this.calls.values()) drop(new Error('closed'))
        this.calls.clear()
        for (const { lost } of this.waiting.values()) lost()
        // The worker sees from the connection that this agent is still there.
        setTimeout(() => this.open().catch(() => {}), RECONNECT).unref()
      })
    }).catch((error) => {
      this.opening = undefined
      throw error
    })
    return this.opening
  }

  write(message) {
    this.socket?.write(`${JSON.stringify(message)}\n`)
  }

  hear(message) {
    if (message.answer) {
      const waiter = this.waiting.get(message.answer)
      return waiter ? waiter.arrived(message.text) : this.early.set(message.answer, message.text)
    }
    const call = this.calls.get(message.call)
    this.calls.delete(message.call)
    if (message.problem) call?.reject(new Refusal(message.problem))
    else call?.resolve(message.result)
  }

  /** The worker knows each question by its id, so it is safe to send a request again. */
  async request(message, attempts = 6) {
    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.open()
        return await new Promise((resolve, reject) => {
          const call = (this.count += 1)
          this.calls.set(call, { resolve, reject })
          this.write({ ...message, call })
        })
      } catch (error) {
        if (error instanceof Refusal) throw error
        if (attempt >= attempts) throw new Refusal('Needs You is not running, so the person did not see this. Ask them in your reply and end your turn. They can turn on Needs You in Orca, in Settings, Plugins.')
        await new Promise((done) => setTimeout(done, 1000))
      }
    }
  }

  /** Waits for the answer to a question that the worker already has. */
  async wait(question, { signal, until }) {
    for (;;) {
      const event = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ end: true }), Math.max(0, until - Date.now()))
        const finish = (value) => {
          clearTimeout(timer)
          resolve(value)
        }
        if (this.early.has(question.id)) finish({ answer: this.early.get(question.id) })
        this.waiting.set(question.id, { arrived: (answer) => finish({ answer }), lost: () => finish({ lost: true }) })
        signal.addEventListener('abort', () => finish({ end: true }), { once: true })
        if (signal.aborted) finish({ end: true })
      })
      this.waiting.delete(question.id)
      if (!event.lost) {
        if (event.end) this.write({ type: 'left', id: question.id })
        return event.answer
      }
      const again = await this.request({ type: 'ask', ...question }, Math.max(1, Math.ceil((until - Date.now()) / 1000)))
      if (again.answer) return again.answer
    }
  }
}

export function main() {
  const { ORCA_TERMINAL_HANDLE, ORCA_WORKSPACE_ID, ORCA_AGENT_SESSION_ID } = process.env
  let client = ''
  const worker = new Worker(() => ({
    type: 'hello', client, cwd: process.cwd(), terminalId: ORCA_TERMINAL_HANDLE || null,
    workspaceId: ORCA_WORKSPACE_ID || null, chatId: ORCA_AGENT_SESSION_ID || null
  }))
  const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`)
  const running = new Map()

  async function call(name, input, meta, signal) {
    if (name === 'ask') {
      const { content, problems } = readAsk(input)
      if (problems) throw new Refusal(`Not sent. The person cannot answer this yet. Change this and call \`ask\` again:\n${problems.map((problem) => `- ${problem}`).join('\n')}`)
      const session = meta.threadId ?? meta.sessionId ?? meta['antigravity.google/conversation_id'] ?? null
      const question = { id: randomBytes(5).toString('hex'), content, session, hold: content.blocking }
      const saved = await worker.request({ type: 'ask', ...question })
      question.id = saved.id
      const answer = saved.answer ?? (content.blocking && (await worker.wait(question, { signal, until: Date.now() + (HOLD[client] ?? HOLD_UNKNOWN) })))
      if (answer) return { text: answer, id: saved.id }
      return { text: content.blocking
        ? `The question is still open (id ${saved.id}). The person has it on their list. End your turn now and do not guess the answer. It arrives here as a message that starts with "Answer from Needs You".`
        : `The person has your question on their list (id ${saved.id}). Continue with your other work. The answer arrives here as a message that starts with "Answer from Needs You". Do not do what the question is about before that.` }
    }
    const question = typeof input.id === 'string' ? input.id.trim() : ''
    if (!question) throw new Refusal('Add `id`: the id that `ask` returned.')
    const { text: result, answered } = await worker.request({ type: name, id: question })
    return { text: result, id: answered ? question : undefined }
  }

  async function answer({ id: request, method, params = {} }) {
    if (method === 'initialize') {
      client = params.clientInfo?.name ?? ''
      return send({ id: request, result: { protocolVersion: params.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'needs-you', title: 'Needs You', version: '0.2.0' }, instructions: INSTRUCTIONS } })
    }
    if (method === 'ping') return send({ id: request, result: {} })
    if (method === 'tools/list') return send({ id: request, result: { tools: TOOLS } })
    if (method === 'notifications/cancelled') return running.get(params.requestId)?.abort()
    if (method !== 'tools/call') return request === undefined ? undefined : send({ id: request, error: { code: -32601, message: `Unknown method ${method}` } })
    if (!TOOLS.some((tool) => tool.name === params.name)) return send({ id: request, error: { code: -32602, message: `Unknown tool ${params.name}` } })

    const meta = params._meta ?? {}
    const stop = new AbortController()
    running.set(request, stop)
    // An agent that hears nothing gives up. Progress keeps the call alive.
    let beats = 0
    const beat = meta.progressToken === undefined ? undefined : setInterval(() => {
      send({ method: 'notifications/progress', params: { progressToken: meta.progressToken, progress: (beats += 1), message: 'Waiting for the person' } })
    }, BEAT)
    try {
      const result = await call(params.name, params.arguments ?? {}, meta, stop.signal)
      if (stop.signal.aborted) return
      send({ id: request, result: { content: [{ type: 'text', text: result.text }] } })
      if (result.id) worker.write({ type: 'received', id: result.id })
    } catch (error) {
      if (!stop.signal.aborted) send({ id: request, result: { content: [{ type: 'text', text: error.message }], isError: true } })
    } finally {
      clearInterval(beat)
      running.delete(request)
    }
  }

  createInterface({ input: process.stdin })
    .on('line', (line) => {
      let message
      try {
        message = JSON.parse(line)
      } catch {
        return send({ id: null, error: { code: -32700, message: 'This is not JSON.' } })
      }
      void answer(message)
    })
    .on('close', () => process.exit(0))
}
