// Runs the installed Claude Code in a scratch Orca terminal against the mock model, and delivers text to it
// with the `orca` command: into a waiting prompt, over an open question menu, and after Claude has left.
// node proofs/terminal-claude.mjs
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { mockModel } from './mock-model.mjs'

const folder = realpathSync(mkdtempSync(join(tmpdir(), 'needs-you-proof-')))
mkdirSync(join(folder, 'config'))
const question = { questions: [{ question: 'Which kiln glaze goes first?', header: 'Glaze', multiSelect: false, options: [{ label: 'Celadon', description: 'Cool green.' }, { label: 'Tenmoku', description: 'Dark brown.' }] }] }
const results = []
const said = []
const model = await mockModel({ tool: 'AskUserQuestion', input: question, onUser: (text) => said.push(text) }, (text) => results.push(text))
const key = 'mock-key-for-a-local-proof'
writeFileSync(join(folder, 'config', '.claude.json'), JSON.stringify({
  hasCompletedOnboarding: true, theme: 'dark', customApiKeyResponses: { approved: [key.slice(-20)], rejected: [] },
  projects: { [process.cwd()]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } }
}))
const orca = (...args) => {
  try { return JSON.parse(execFileSync('orca', [...args, '--json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) }
  catch (error) { return JSON.parse(error.stdout) }
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms))
const command = `CLAUDE_CONFIG_DIR=${folder}/config ANTHROPIC_BASE_URL=${model.url} ANTHROPIC_API_KEY=${key} DISABLE_AUTOUPDATER=1 CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1 claude`
const terminal = orca('terminal', 'create', '--title', 'needs-you proof', '--command', command).result.terminal.handle
const show = () => { const { agentIdentity = null, agentWait = null } = orca('terminal', 'show', '--terminal', terminal).result?.terminal ?? {}; return { agentIdentity, agentWait } }
const screen = () => orca('terminal', 'read', '--terminal', terminal, '--screen').result?.terminal?.tail?.filter((line) => line.trim()).slice(-14) ?? []
const state = () => orca('agent', 'list').result.agents.find((agent) => agent.terminalHandle === terminal)?.state ?? null
const send = (text, id = randomUUID()) => { const { ok, error, result } = orca('terminal', 'send', '--terminal', terminal, '--text', text, '--enter', '--retry-request', id); return { ok, code: error?.code, stages: result?.send?.prompt?.stages, observation: result?.send?.prompt?.observation, replayed: result?.mutation?.replayed } }
const step = (name, detail) => console.log(JSON.stringify({ step: name, ...detail }))
try {
  await pause(6000)
  step('started', { ...show(), state: state(), screen: screen() })
  step('first message', send('Please start.'))
  await pause(5000)
  step('question menu is open', { ...show(), state: state(), screen: screen() })
  const id = randomUUID()
  step('message over the menu', send('Answer: Celadon', id))
  step('same request again', send('Answer: Celadon', id))
  step('escape', { ok: orca('terminal', 'send', '--terminal', terminal, '--text', '\u001b').ok })
  await pause(2000)
  step('menu is closed', { ...show(), state: state(), screen: screen() })
  step('message after the menu', send('Answer: Celadon\nSecond line.', id))
  await pause(4000)
  step('model received', { toolResults: results, userTexts: said.slice(-3) })
  send('/exit')
  await pause(3000)
  step('Claude left', { ...show(), state: state() })
} finally {
  orca('terminal', 'close', '--terminal', terminal)
  model.close()
}
