// Measures how long an installed agent waits for a tool's answer, or runs the real `ask` tool in it.
// node proofs/agent-wait.mjs <claude|codex|antigravity|opencode> <seconds|ask> [progress] [NAME=value ...]
// On a Mac the agent can reach this computer only, so no model run can cost anything.
import { spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mockModel } from './mock-model.mjs'

const [agent, secondsText, ...options] = process.argv.slice(2)
const progress = options.includes('progress')
const extraEnv = Object.fromEntries(options.filter((option) => option.includes('=')).map((option) => option.split('=')))
const asking = secondsText === 'ask'
const seconds = asking ? 0 : Number(secondsText)
// A socket path has at most 104 characters on macOS, so this folder is not in the long temporary one.
const folder = realpathSync(mkdtempSync('/tmp/needs-you-proof-'))
const log = join(folder, 'server.jsonl')
const here = dirname(fileURLToPath(import.meta.url))
for (const name of ['home', 'config', 'work']) mkdirSync(join(folder, name))
const { command: serverCommand, args: serverArgs } = asking
  ? JSON.parse(readFileSync(join(here, '..', 'orca-plugin.json'), 'utf8')).contributes.mcpServers[0]
  : { command: process.execPath, args: [join(here, 'wait-server.mjs')] }
const question = {
  task: 'Glaze the test tiles.', title: 'Which glaze goes first?', recommended: 'Celadon goes on all 12 tiles.', now: 'The tiles are bare.',
  waiting: 'The kiln waits.', blocking: true,
  proposals: [{ text: 'Use celadon', alternatives: [{ text: 'Celadon', result: 'Green tiles.' }, { text: 'Tenmoku', result: 'Brown tiles.' }] }]
}
// Stands in for the plugin's worker: it takes the question and answers it after two seconds.
let worker
if (asking) {
  const home = join(folder, 'home', '.orca', 'needs-you')
  mkdirSync(home, { recursive: true })
  copyFileSync(join(here, '..', 'server', 'server.mjs'), join(home, 'server.mjs'))
  worker = createServer((socket) => socket.on('data', (data) => {
    for (const line of data.toString().trim().split('\n')) {
      const { type, call, id, content, ...rest } = JSON.parse(line)
      appendFileSync(log, `${JSON.stringify({ at: Date.now() - begin, event: type, ...rest, ...(content ? { title: content.title } : {}) })}\n`)
      if (type !== 'ask') continue
      socket.write(`${JSON.stringify({ call, result: { id } })}\n`)
      setTimeout(() => socket.write(`${JSON.stringify({ answer: id, text: 'Go, as you recommended.' })}\n`), 2000)
    }
  })).listen(join(home, 'worker.sock'))
}

let result = null
const begin = Date.now()
const model = await mockModel(asking ? { tool: 'ask', input: question } : { tool: 'wait', input: { seconds } }, (text) => {
  result ??= { afterSeconds: Math.round((Date.now() - begin) / 100) / 10, text: text.slice(0, 600) }
})
const probeEnv = { PROOF_LOG: log, PROOF_NAMED: 'set-by-config', ...(progress ? { PROOF_PROGRESS: '1' } : {}) }
const mcp = join(folder, 'mcp.json')
writeFileSync(mcp, JSON.stringify({ mcpServers: { probe: { command: serverCommand, args: serverArgs, env: probeEnv } } }))
const toml = (value) => JSON.stringify(value)
const runs = {
  claude: {
    args: ['-p', 'go', `--mcp-config=${mcp}`, '--strict-mcp-config', '--allowedTools', `mcp__probe__${asking ? 'ask' : 'wait'}`, '--output-format', 'text'],
    env: { CLAUDE_CONFIG_DIR: join(folder, 'config'), ANTHROPIC_BASE_URL: model.url, ANTHROPIC_API_KEY: 'mock', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' }
  },
  codex: {
    args: [
      'exec', '--skip-git-repo-check', '--dangerously-bypass-approvals-and-sandbox',
      ...Object.entries({
        model: '"mock"', model_provider: '"mock"', 'model_providers.mock.name': '"mock"', 'model_providers.mock.base_url': toml(`${model.url}/v1`),
        'model_providers.mock.wire_api': '"responses"', 'analytics.enabled': 'false',
        'mcp_servers.probe.command': toml(serverCommand), 'mcp_servers.probe.args': toml(serverArgs),
        'mcp_servers.probe.env': `{${Object.entries(probeEnv).map(([key, value]) => `${key}=${toml(value)}`).join(',')}}`
      }).flatMap(([key, value]) => ['-c', `${key}=${value}`]),
      'go'
    ],
    env: { CODEX_HOME: join(folder, 'config') }
  }
}
runs.opencode = {
  args: ['run', '--model', 'anthropic/claude-sonnet-4-5', 'go'],
  env: {
    OPENCODE_DISABLE_AUTOUPDATE: '1', OPENCODE_DISABLE_MODELS_FETCH: '1',
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      provider: { anthropic: { options: { baseURL: `${model.url}/v1`, apiKey: 'mock' } } },
      permission: 'allow',
      mcp: { probe: { type: 'local', command: [serverCommand, ...serverArgs], environment: probeEnv, enabled: true } }
    })
  }
}
runs.antigravity = {
  command: 'agy',
  args: ['--no-server', '--dangerously-skip-permissions', '--print', 'go'],
  env: { GEMINI_API_KEY: 'mock', GOOGLE_GEMINI_BASE_URL: model.url }
}
if (agent === 'antigravity') {
  const gemini = join(folder, 'home', '.gemini')
  for (const name of ['config', 'antigravity-cli']) mkdirSync(join(gemini, name), { recursive: true })
  writeFileSync(join(gemini, 'antigravity-cli', 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }))
  writeFileSync(join(gemini, 'config', 'mcp_config.json'), JSON.stringify({ mcpServers: { probe: { command: serverCommand, args: serverArgs, env: probeEnv } } }))
}
const run = runs[agent]
const thisComputerOnly = '(version 1)(allow default)(deny network-outbound (remote ip))(allow network-outbound (remote ip "localhost:*"))'
const [command, args] = process.platform === 'darwin'
  ? ['sandbox-exec', ['-p', thisComputerOnly, run.command ?? agent, ...run.args]]
  : [run.command ?? agent, run.args]
// A marker stands in for Orca's terminal variable, to see whether the agent hands it to the server.
const env = { PATH: process.env.PATH, HOME: join(folder, 'home'), TMPDIR: tmpdir(), ORCA_TERMINAL_HANDLE: 'term_marker', ...run.env, ...extraEnv }
const child = spawn(command, args, { cwd: join(folder, 'work'), env, stdio: ['ignore', 'pipe', 'pipe'] })
let output = ''
child.stdout.on('data', (chunk) => { output += chunk })
child.stderr.on('data', (chunk) => { output += chunk })
const code = await new Promise((done) => child.on('exit', done))
model.close()
worker?.close()
const events = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
console.log(JSON.stringify({ agent, asked: secondsText, progress, extraEnv, code, result, events, ...(result ? {} : { output: output.slice(-1500) }) }, null, 1))
