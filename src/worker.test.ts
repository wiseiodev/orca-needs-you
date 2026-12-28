// The whole way of a question: the real server process, started with the manifest's own command, the real worker, and
// stand-ins for Orca's host and for the `orca` command.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { mock } from 'node:test'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import type { Ask } from './protocol.ts'
import * as main from './worker.ts'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function until<T>(read: () => T | Promise<T>, ms = 8_000): Promise<Exclude<T, null | undefined | false | 0>> {
  for (const end = performance.now() + ms; performance.now() < end; await pause(20)) {
    const value = await read()
    if (value) return value as Exclude<T, null | undefined | false | 0>
  }
  throw new Error(`Nothing after ${ms} ms: ${read}`)
}

const question = {
  task: 'Print a map of the orchard.',
  title: 'Which trees go on the map?',
  recommended: 'The map shows all 40 trees.',
  now: 'The map shows no trees.',
  waiting: 'The print waits.',
  blocking: true,
  proposals: [
    { text: 'Show every tree', alternatives: [{ text: 'All 40', result: 'The map is full.' }, { text: 'Only apples', result: 'Pears are missing.' }] }
  ]
}

let home: string
let workspace: string
let isWorkspaceThere: boolean
let agents: Record<string, unknown>[]
let resume: () => unknown
let host: ReturnType<typeof mockHost>
let worker: Awaited<ReturnType<typeof mountWorker>>
const servers: ChildProcess[] = []

const makeHost = (storage = {}) => mockHost({
  storage,
  results: {
    'project.list': { projects: [{ id: 'p1', name: 'Orchard', kind: 'git', hostId: 'local', path: workspace }], truncated: false },
    'workspace.list': () => ({ workspaces: isWorkspaceThere ? [{ id: 'w1', kind: 'worktree', name: 'Tree map', projectId: 'p1', path: workspace, branch: 'feat/map', hostId: 'local' }] : [], truncated: false }),
    'workspace.readContext': { workspaceId: 'w1', branch: 'feat/map', displayName: 'Tree map', terminals: [] },
    'agents.list': () => ({ agents }),
    'agent.resume': () => resume(),
    'terminal.read': { lines: ['────────', 'Reading trees…', 'Two trees have no name', '  '], truncated: false },
    'statusBar.update': { ok: true },
    'notifications.show': { delivered: true },
    'terminal.focus': { focused: true },
    'editor.open': { opened: true }
  }
})
/** What the `orca` command prints: one answer for all, or for commands such as `terminal send` their own. */
const orcaAnswers = (answer: Record<string, unknown>) => writeFileSync(join(home, 'answer.json'), JSON.stringify(answer))
const typed = () => (existsSync(join(home, 'calls')) ? readFileSync(join(home, 'calls'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[]) : [])
const asks = async () => ((await worker.request('asks.list')) as { asks: Ask[] }).asks
const count = () => (host.callsOf('statusBar.update').at(-1) as { text: string }).text

const sends = () => typed().filter(([, verb]) => verb === 'send')
const listed = (terminalId: string, sessionId: string | null, kind = 'claude') => ({ terminalId, title: 'Map', agent: kind, state: 'working', stateStartedAt: 1, sessionId, task: null })
/** The worker looks for closed agents a thousand times as often as in Orca. */
async function hurry() {
  await worker.deactivate()
  const start = setInterval
  mock.method(globalThis, 'setInterval', ((run: () => void, ms: number) => start(run, ms / 1000)) as typeof setInterval)
  worker = await mountWorker(main, { host })
}
/** Every agent ends, and with it its ask tool. */
function closeAgents() {
  for (const server of servers.splice(0)) server.kill()
  agents = []
}

/** An agent with the ask tool, as Orca starts it. */
function agent(env: Record<string, string> = { ORCA_TERMINAL_HANDLE: 't1', ORCA_WORKSPACE_ID: `repo::${workspace}` }, client = 'claude-code') {
  const { command, args } = manifest.contributes.mcpServers[0]
  const child = spawn(command, args, { cwd: workspace, env: { PATH: process.env.PATH, HOME: home, ...env }, stdio: ['pipe', 'pipe', 'inherit'] })
  const calls = new Map<number, (result: any) => void>()
  let last = 0
  createInterface({ input: child.stdout }).on('line', (line) => {
    const { id, result } = JSON.parse(line)
    calls.get(id)?.(result)
  })
  const request = (method: string, params: object): Promise<any> => new Promise((resolve) => {
    calls.set((last += 1), resolve)
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: last, method, params })}\n`)
  })
  void request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: client } })
  servers.push(child)
  return {
    call: async (name: string, input: object, meta = {}) => {
      const { content, isError } = await request('tools/call', { name, arguments: input, _meta: meta })
      return { text: content[0].text as string, isError: !!isError }
    },
    cancel: () => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: last } })}\n`)
  }
}

beforeEach(async () => {
  // A socket path has at most 104 characters on macOS, and the test kit's own temporary folder is longer.
  home = realpathSync(mkdtempSync('/tmp/ny-'))
  workspace = join(home, 'map')
  mkdirSync(workspace)
  writeFileSync(join(home, 'orca'), '#!/usr/bin/env node\nconst fs = require("fs")\nconst args = process.argv.slice(2)\nfs.appendFileSync(__dirname + "/calls", JSON.stringify(args) + "\\n")\nconst answer = JSON.parse(fs.readFileSync(__dirname + "/answer.json"))\nprocess.stdout.write(JSON.stringify(answer[args.slice(0, 2).join(" ")] ?? answer))\n', { mode: 0o755 })
  orcaAnswers({ ok: true, result: {} })
  process.env.HOME = home
  process.env.ORCA_CLI_COMMAND = join(home, 'orca')
  isWorkspaceThere = true
  agents = [listed('t1', 's1')]
  resume = () => {
    agents = [listed('t2', 's1')]
    return { terminalId: 't2', started: true }
  }
  host = makeHost()
  worker = await mountWorker(main, { host })
})
afterEach(async () => {
  for (const server of servers.splice(0)) server.kill()
  mock.restoreAll()
  await worker.deactivate()
  rmSync(home, { recursive: true, force: true })
})

test('a blocking question waits, survives an undo, and gets the answer as its result', async () => {
  const result = agent().call('ask', question)
  const [ask] = await until(async () => (await asks()).length && asks())
  assert.equal(ask.project.name, 'Orchard')
  assert.equal(ask.workspace.name, 'Tree map')
  assert.deepEqual(ask.agent, { kind: 'claude', title: 'Map', terminalId: 't1', sessionId: 's1' })
  assert.equal(count(), 'Needs You 1')
  assert.deepEqual(host.callsOf('notifications.show'), [{ title: 'Orchard needs you', body: question.title }])

  await worker.request('asks.answer', { id: ask.id, action: 'go', holdMs: 30_000 })
  await worker.request('asks.undo', { id: ask.id })
  await worker.request('asks.answer', { id: ask.id, action: 'revise', picks: { 1: 'b' }, notes: { 1: 'Add names.' }, holdMs: 100 })
  const { text } = await result
  assert.match(text, /Which trees go on the map\?/)
  assert.match(text, /B, Only apples \(Pears are missing\.\)/)
  assert.match(text, /Note: Add names\./)
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  assert.equal(count(), 'Needs You')
  assert.deepEqual(typed(), [])
  assert.deepEqual(host.refusals, [])
})

test('without a waiting call the answer goes to the terminal, once, with a retry after a failure', async () => {
  const { text } = await agent().call('ask', { ...question, blocking: false })
  assert.match(text, /on their list/)
  const [{ id }] = await asks()
  orcaAnswers({ ok: false, error: { code: 'agent_prompt_blocked', message: 'blocked' } })
  await worker.request('asks.answer', { id, action: 'reply', note: 'Ask me \u001b[31mtomorrow.' })
  const failed = await until(async () => (await asks()).find(({ answer }) => answer?.delivered === 'failed'))
  assert.match(failed.answer!.problem!, /menu that only you can answer/)

  orcaAnswers({ ok: true, result: {} })
  await worker.request('asks.retry', { id })
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  const [first, second] = sends()
  assert.deepEqual(first, second)
  assert.deepEqual(first.slice(0, 5), ['terminal', 'send', '--terminal', 't1', '--text'])
  assert.match(first[5], /a reply, not a go.*\nAsk me \[31mtomorrow\.$/)
  assert.equal(first[7], '--retry-request')
})

test('nothing is typed when the agent has ended, because its terminal is a shell', async () => {
  await agent().call('ask', { ...question, blocking: false })
  agents = []
  const [{ id }] = await asks()
  await worker.request('asks.answer', { id, action: 'go' })
  const { answer } = await until(async () => (await asks()).find((ask) => ask.answer?.delivered === 'failed'))
  assert.match(answer!.problem!, /has ended/)
  assert.deepEqual(typed(), [])
})

test('a question outlives its agent, and its answer opens the agent again, once', async () => {
  await hurry()
  void agent().call('ask', question)
  const [{ id }] = await until(async () => (await asks()).length && asks())
  await assert.rejects(worker.request('asks.dismiss', { id }) as Promise<unknown>, /still waits/)
  closeAgents()
  await until(async () => (await asks())[0].reopens)
  assert.equal(count(), 'Needs You 1')

  await worker.request('asks.answer', { id, action: 'go', holdMs: 30_000 })
  await worker.request('asks.undo', { id })
  assert.deepEqual([(await asks())[0].state, host.callsOf('agent.resume')], ['open', []])

  orcaAnswers({ 'terminal wait': { ok: true, result: { wait: { satisfied: true } } }, 'terminal send': { ok: false, error: { code: 'no_answer', message: '' } } })
  await worker.request('asks.answer', { id, action: 'reply', note: 'Ask `date` $(date).' })
  await until(async () => (await asks())[0].answer?.delivered === 'failed')
  orcaAnswers({ ok: true, result: {} })
  await worker.request('asks.retry', { id })
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  assert.deepEqual(host.callsOf('agent.resume'), [{ workspaceId: 'w1', agent: 'claude', sessionId: 's1' }])
  assert.equal(new Set(sends().map((args) => args.join())).size, 1)
  assert.deepEqual(sends()[0].slice(2, 4), ['--terminal', 't2'])
  assert.ok(sends()[0][5].includes('Ask `date` $(date).'))
  assert.equal((await asks())[0].reopens, undefined)
  assert.deepEqual(host.callsOf('terminal.focus'), [])
})

test('an agent that Orca put to sleep is still listed, and an answer opens it again', async () => {
  await hurry()
  await agent().call('ask', { ...question, blocking: false })
  closeAgents()
  agents = [listed('t1', 's1')]
  orcaAnswers({ ok: true, result: { wait: { satisfied: true } }, 'terminal show': { ok: true, result: { terminal: { writable: false } } } })
  const [{ id }] = await until(async () => (await asks())[0].reopens && asks())
  await worker.request('asks.answer', { id, action: 'go' })
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  assert.deepEqual([host.callsOf('agent.resume').length, sends().map((args) => args[3])], [1, ['t2']])
})

test('two answers for one closed agent open it once', async () => {
  const claude = agent()
  await claude.call('ask', { ...question, blocking: false })
  await claude.call('ask', { ...question, title: 'Which paper?', blocking: false })
  closeAgents()
  await pause(100)
  const open = resume
  resume = async () => (await pause(100), open())
  orcaAnswers({ ok: true, result: { wait: { satisfied: true } } })
  await Promise.all((await asks()).map(({ id }) => worker.request('asks.answer', { id, action: 'go' })))
  await until(async () => (await asks()).every(({ answer }) => answer?.delivered === 'yes'))
  assert.equal(host.callsOf('agent.resume').length, 1)
  assert.deepEqual(sends().map((args) => args[3]), ['t2', 't2'])
})

test('an agent that is open again by itself gets the answer, and no second one starts', async () => {
  await hurry()
  agents = [listed('t1', 's1', 'codex')]
  await agent({}, 'codex-mcp-client').call('ask', { ...question, blocking: false }, { threadId: 's1' })
  closeAgents()
  const [{ id }] = await until(async () => (await asks())[0].reopens && asks())
  // Orca does not know the session of a Codex that a person resumed, until its first message.
  agents = [listed('t9', null, 'codex')]
  await worker.request('asks.answer', { id, action: 'go' })
  const { answer } = await until(async () => (await asks()).find((ask) => ask.answer?.delivered === 'failed'))
  assert.match(answer!.problem!, /may be this one/)
  agents = [listed('t9', 's1', 'codex')]
  await worker.request('asks.retry', { id })
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  assert.deepEqual(host.callsOf('agent.resume'), [])
  assert.deepEqual(sends().map((args) => args[3]), ['t9'])
})

test('nothing is typed when an agent does not come back with its conversation', async () => {
  await agent().call('ask', { ...question, blocking: false })
  closeAgents()
  await pause(100)
  const [{ id }] = await asks()
  const problem = async (sent: Promise<unknown>) => {
    await sent
    return (await until(async () => (await asks()).find(({ answer }) => answer?.delivered === 'failed'))).answer!.problem!
  }
  const open = resume
  resume = () => { throw new Error('No room.') }
  assert.match(await problem(worker.request('asks.answer', { id, action: 'go' })), /did not open the agent again: .*No room/)
  // A shell is there, or an agent in a new conversation.
  resume = () => (open(), agents = [], { terminalId: 't2', started: true })
  orcaAnswers({ ok: true, result: { wait: { satisfied: true } } })
  const now = Date.now
  let late = 0
  mock.method(Date, 'now', () => now() + late)
  setTimeout(() => (late = 31_000), 200)
  assert.match(await problem(worker.request('asks.retry', { id })), /did not open again with its earlier conversation/)
  orcaAnswers({ ok: true, result: { wait: { satisfied: false, blockedReason: 'agent-trust-workspace' } } })
  assert.match(await problem(worker.request('asks.retry', { id })), /menu that only you can answer/)
  assert.deepEqual(sends(), [])
})

test('a question is gone when its agent cannot open again, and a closed one can be removed', async () => {
  await hurry()
  agents = [listed('t1', 's1'), listed('t3', null), listed('t4', 's4', 'antigravity'), { ...listed('', 's5', 'codex'), terminalId: null }]
  const ask = (terminal: string, client: string, title: string) =>
    agent({ ORCA_TERMINAL_HANDLE: terminal, ORCA_WORKSPACE_ID: `repo::${workspace}` }, client).call('ask', { ...question, title, blocking: false })
  await ask('t1', 'claude-code', 'Keep?')
  await ask('t1', 'claude-code', 'Remove?')
  await ask('t3', 'claude-code', 'No session?')
  await ask('t4', 'antigravity-client', 'Another kind?')
  await agent({}, 'codex-mcp-client').call('ask', { ...question, title: 'A chat?', blocking: false }, { threadId: 's5' })
  closeAgents()
  const states = async () => Object.fromEntries((await asks()).map(({ title, state, reopens }) => [title, reopens ? 'reopens' : state]))
  await until(async () => Object.values(await states()).every((state) => state !== 'open'))
  assert.deepEqual(await states(), { 'Keep?': 'reopens', 'Remove?': 'reopens', 'No session?': 'gone', 'Another kind?': 'gone', 'A chat?': 'gone' })
  await worker.request('asks.dismiss', { id: (await asks()).find(({ title }) => title === 'Remove?')!.id })
  isWorkspaceThere = false
  await until(async () => (await states())['Keep?'] === 'gone')
  assert.equal((await states())['Remove?'], undefined)
})

test('a waiting call and a held answer survive a restart of the worker', async () => {
  const result = agent().call('ask', question)
  const [{ id }] = await until(async () => (await asks()).length && asks())
  await worker.request('asks.answer', { id, action: 'go', holdMs: 1_500 })
  await worker.deactivate()
  host = makeHost(host.data().storage)
  worker = await mountWorker(main, { host })
  assert.match((await result).text, /Go, as you recommended\./)
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  assert.deepEqual(typed(), [])
})

test('the same question again stays one, other words are another one, and a stopped call still gets its answer', async () => {
  const claude = agent()
  void claude.call('ask', question)
  const [{ id }] = await until(async () => (await asks()).length && asks())
  claude.cancel()
  const again = claude.call('ask', question)
  await pause(200)
  assert.equal((await asks()).length, 1)
  claude.cancel()
  await pause(100)
  await claude.call('ask', { ...question, recommended: 'The map shows no trees at all.', blocking: false })
  assert.deepEqual((await asks()).map((ask) => [ask.id === id, ask.state]), [[false, 'open'], [true, 'withdrawn']])
  const other = (await asks())[0].id
  assert.match((await claude.call('check', { id: other })).text, /no answer yet/)
  await worker.request('asks.answer', { id: other, action: 'go' })
  await until(() => sends().length)
  void again
})

test('an answer reaches a chat once: after a lost reply it goes out again only with the id from Orca', async () => {
  const chat = agent({ ORCA_AGENT_SESSION_ID: 'c1' })
  const ask = async (title: string) => {
    await chat.call('ask', { ...question, title, blocking: false })
    return (await asks()).find((ask) => ask.title === title)!.id
  }
  const settled = (id: string) => until(async () => (await asks()).find((ask) => ask.id === id && /yes|failed/.test(ask.answer?.delivered ?? '')))
  const orcaSays = (send: unknown) => orcaAnswers({ 'agent list': { ok: true, result: { agents: [{ orcaSessionId: 'c1', kind: 'chat' }] } }, 'agent send': send })
  const ids = (title: string) => sends().filter((args) => args[3].includes(title)).map((args) => (args[4] === '--retry-request' ? args[5] : null))
  const lost = { ok: false, error: { code: 'runtime_unavailable', message: '', data: { orchestrationRequestId: 'r1' } } }
  const accepted = { ok: true, result: { status: 'accepted' } }

  orcaSays(lost)
  const one = await ask('Lost?')
  await worker.request('asks.answer', { id: one, action: 'go' })
  await until(() => sends().length)
  orcaSays(accepted)
  assert.equal((await settled(one)).answer!.delivered, 'yes')
  assert.deepEqual(ids('Lost?'), [null, 'r1'])
  assert.deepEqual(sends()[0].slice(0, 3), ['agent', 'send', 'c1'])

  // Orca died without a word, so only the person sends it again.
  orcaSays({ ok: false, error: { code: 'no_answer', message: '' } })
  const two = await ask('No word?')
  await worker.request('asks.answer', { id: two, action: 'go' })
  assert.match((await settled(two)).answer!.problem!, /cannot tell whether/)
  assert.deepEqual(ids('No word?'), [null])
  orcaSays(accepted)
  await worker.request('asks.retry', { id: two })
  assert.equal((await settled(two)).answer!.delivered, 'yes')
  assert.deepEqual(ids('No word?'), [null, null])

  // The worker stopped while the answer was on its way: with the id from Orca it repeats, without one the person decides.
  for (const [title, request] of [['Restart?', null], ['Restart with an id?', 'r9']] as const) {
    const id = await ask(title)
    await worker.request('asks.answer', { id, action: 'go', holdMs: 30_000 })
    await worker.deactivate()
    const storage = host.data().storage as Record<string, any>
    delete storage[`ask:${id}`].ask.answer.heldUntil
    storage[`ask:${id}`].letter.request = request
    host = makeHost(storage)
    worker = await mountWorker(main, { host })
    const { delivered, problem = '' } = (await settled(id)).answer!
    assert.equal(delivered, request ? 'yes' : 'failed')
    assert.match(problem, request ? /^$/ : /cannot tell whether/)
    assert.deepEqual(ids(title), request ? [request] : [])
  }
})

test('Codex tells only its own session, and Orca names the chat of it', async () => {
  agents = [{ ...listed('', 's7', 'codex'), terminalId: null }]
  await agent({}, 'codex-mcp-client').call('ask', { ...question, blocking: false }, { threadId: 's7' })
  orcaAnswers({ ok: true, result: {}, 'agent show': { ok: false, error: { code: 'agent_provider_id', message: 's7 is not its Orca session ID. Address it as orca_session_id:c-7.' } } })
  await worker.request('asks.answer', { id: (await asks())[0].id, action: 'go' })
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  assert.deepEqual(sends().map((args) => args.slice(0, 3)), [['agent', 'send', 'c-7']])
})

test('Codex sends no terminal, so its session finds the agent; withdraw takes the question off', async () => {
  agents = [{ terminalId: 't7', title: null, agent: 'codex', state: 'working', stateStartedAt: 1, sessionId: 'codex-7', task: null }]
  const codex = agent({}, 'codex-mcp-client')
  await codex.call('ask', { ...question, blocking: false }, { threadId: 'codex-7' })
  const [ask] = await asks()
  assert.deepEqual([ask.agent.kind, ask.agent.terminalId], ['codex', 't7'])
  await codex.call('withdraw', { id: ask.id })
  assert.equal((await asks())[0].state, 'withdrawn')
})

test('a call without context is refused, and says what to add', async () => {
  const { text, isError } = await agent().call('ask', { title: 'Merge?', blocking: true, proposals: [{ text: 'Merge it', alternatives: [{ text: 'Yes' }] }] })
  assert.ok(isError)
  for (const part of ['`task`', '`now`', '`recommended`', '`waiting`', 'two to six choices', 'say what happens with "Yes"']) assert.ok(text.includes(part), part)
  assert.deepEqual(await asks(), [])
})

test('reads the agent’s own question tool, closes its menu, and sees an answer in the terminal', async () => {
  const event = {
    agent: 'claude', workspaceId: `repo::${workspace}`, terminalId: 't1', tool: 'AskUserQuestion', callId: 'c1',
    input: { questions: [{ question: 'Which fruit?', options: [{ label: 'Pear', description: 'Soft.' }, { label: 'Apple (Recommended)', description: 'Firm.' }] }] }
  }
  assert.equal((await worker.hooks.fire('agent.tool.before', event)).kind, 'continue')
  const [ask] = await until(async () => (await asks()).length && asks())
  assert.deepEqual(ask.proposals[0].alternatives, [{ id: 'a', text: 'Apple', result: 'Firm.' }, { id: 'b', text: 'Pear', result: 'Soft.' }])
  orcaAnswers({ ok: true, result: { terminal: { tail: ['Which fruit?', '❯ 1. Pear', '  2. Apple (Recommended)', 'enter to select · esc to cancel'] } } })
  await worker.request('asks.answer', { id: ask.id, action: 'go' })
  await until(async () => (await asks())[0].answer?.delivered === 'yes')
  assert.deepEqual(typed().map((args) => args.slice(0, 2).join(' ') + (args.includes('\u001b') ? ' escape' : '')), ['terminal read', 'terminal send escape', 'terminal send'])

  await worker.hooks.fire('agent.tool.before', { ...event, callId: 'c2' })
  await until(async () => (await asks()).length === 2)
  await worker.hooks.fire('agent.tool.after', { ...event, callId: 'c2' })
  await until(async () => (await asks()).every(({ answer }) => answer?.delivered === 'yes'))
})

test('lists an agent that waits without a question, until it goes on', async () => {
  agents = [{ terminalId: 't1', title: 'Map', agent: 'antigravity', state: 'blocked', stateStartedAt: 1, sessionId: null, task: null }]
  const status = { workspaceId: null, workspaceListId: 'w1', paneKey: 'x', terminalId: 't1', receivedAt: 1 }
  await worker.emit('agent.status.changed', { ...status, state: 'blocked' })
  const [ask] = await until(async () => (await asks()).length && asks())
  assert.equal(ask.source, 'terminal')
  assert.equal(ask.evidence![0].code, 'Reading trees…\nTwo trees have no name')
  agents[0].state = 'working'
  await worker.emit('agent.status.changed', { ...status, state: 'working' })
  await until(async () => !(await asks()).length)
})

test('opens the page beside the work, and shows only files that the question names', async () => {
  writeFileSync(join(workspace, 'map.png'), 'picture')
  await agent().call('ask', { ...question, blocking: false, evidence: [{ label: 'The map', image: 'map.png' }] })
  const [{ id }] = await asks()
  await worker.request('page.open', { id })
  assert.equal(JSON.parse(readFileSync(join(workspace, '.needs-you/Needs You.needs-you'), 'utf8')).ask, id)
  assert.deepEqual(host.callsOf('editor.open'), [{ workspaceId: 'w1', path: '.needs-you/Needs You.needs-you' }])
  assert.deepEqual(await worker.request('evidence.image', { id, path: 'map.png' }), { dataUrl: `data:image/png;base64,${btoa('picture')}` })
  await assert.rejects(worker.request('evidence.image', { id, path: '../secret.png' }) as Promise<unknown>, /does not name that file/)
})
