// The whole way of a question: the real server process, started with the manifest's own command, the real worker, and
// stand-ins for Orca's host and for the `orca` command.
import { type ChildProcess, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterEach, assert, beforeEach, mockHost, mountWorker, test } from 'orca/testing'
import type { Ask } from './protocol.ts'
import * as main from './worker.ts'

const manifest = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
async function until<T>(read: () => T | Promise<T>, ms = 8_000): Promise<Exclude<T, null | undefined | false | 0>> {
  for (const end = Date.now() + ms; Date.now() < end; await pause(20)) {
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
let agents: Record<string, unknown>[]
let host: ReturnType<typeof mockHost>
let worker: Awaited<ReturnType<typeof mountWorker>>
const servers: ChildProcess[] = []

const makeHost = (storage = {}) => mockHost({
  storage,
  results: {
    'project.list': { projects: [{ id: 'p1', name: 'Orchard', kind: 'git', hostId: 'local', path: workspace }], truncated: false },
    'workspace.list': { workspaces: [{ id: 'w1', kind: 'worktree', name: 'Tree map', projectId: 'p1', path: workspace, branch: 'feat/map', hostId: 'local' }], truncated: false },
    'workspace.readContext': { workspaceId: 'w1', branch: 'feat/map', displayName: 'Tree map', terminals: [] },
    'agents.list': () => ({ agents }),
    'terminal.read': { lines: ['────────', 'Reading trees…', 'Two trees have no name', '  '], truncated: false },
    'statusBar.update': { ok: true },
    'notifications.show': { delivered: true },
    'terminal.focus': { focused: true },
    'editor.open': { opened: true }
  }
})
const orcaAnswers = (answer: unknown) => writeFileSync(join(home, 'answer.json'), JSON.stringify(answer))
const typed = () => (existsSync(join(home, 'calls')) ? readFileSync(join(home, 'calls'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as string[]) : [])
const asks = async () => ((await worker.request('asks.list')) as { asks: Ask[] }).asks
const count = () => (host.callsOf('statusBar.update').at(-1) as { text: string }).text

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
  writeFileSync(join(home, 'orca'), '#!/usr/bin/env node\nconst fs = require("fs")\nfs.appendFileSync(__dirname + "/calls", JSON.stringify(process.argv.slice(2)) + "\\n")\nprocess.stdout.write(fs.readFileSync(__dirname + "/answer.json"))\n', { mode: 0o755 })
  orcaAnswers({ ok: true, result: {} })
  process.env.HOME = home
  process.env.ORCA_CLI_COMMAND = join(home, 'orca')
  agents = [{ terminalId: 't1', title: 'Map', agent: 'claude', state: 'working', stateStartedAt: 1, sessionId: 's1', task: null }]
  host = makeHost()
  worker = await mountWorker(main, { host })
})
afterEach(async () => {
  for (const server of servers.splice(0)) server.kill()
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
  const [first, second] = typed()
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
  await until(() => typed().length)
  void again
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
