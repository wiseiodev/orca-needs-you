import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Saved } from './inbox.ts'
import { listAgents, resumable, running, type Session } from './places.ts'
import type { Proposal } from './protocol.ts'

/** On Linux `orca` is a screen reader, so Orca calls its command `orca-ide` there. */
const COMMAND = process.platform === 'darwin' ? '/Applications/Orca.app/Contents/Resources/bin/orca' : 'orca-ide'
const READY_MS = 30_000
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const squash = (text: string) => text.replace(/\s+/g, '')

export class OrcaError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** Runs the `orca` command that belongs to this app. */
export function orcaCommand<T = unknown>(args: string[]): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(process.env.ORCA_CLI_COMMAND || COMMAND, [...args, '--json'], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (failure, stdout) => {
      try {
        const { ok, result, error } = JSON.parse(stdout)
        if (ok) resolve(result as T)
        else reject(new OrcaError(error?.code ?? 'unknown', error?.message ?? 'Orca gave no reason.'))
      } catch {
        reject(new OrcaError('no_answer', failure?.message ?? 'Orca did not answer.'))
      }
    })
  })
}

type Host = OrcaWorkerApi['host']

const REASONS: Record<string, string> = {
  agent_prompt_blocked: 'The agent shows a menu that only you can answer. Open the terminal, answer it there, then try again.',
  terminal_handle_stale: 'The agent’s terminal is closed.',
  // Orca keeps the id of a letter that it typed, and refuses it in another terminal.
  request_mismatch: 'The agent already got this answer before it closed. Open the terminal to check, then remove this question.',
  no_answer: 'Orca did not answer. Try again.'
}

/** Where the agent of a question reads now: its terminal, or its chat when there is none. Undefined when it is closed. */
export async function findOpen(host: Host, { ask, chatId }: Saved, run = orcaCommand): Promise<{ terminalId: string | null } | undefined> {
  const agents = await running(host, ask)
  if (agents.length && !(await resumable(host, ask))) return { terminalId: agents[0].terminalId ?? ask.agent.terminalId }
  for (const { terminalId } of agents) if (terminalId && (await takesText(terminalId, run))) return { terminalId }
  if (!chatId || agents.length) return
  // A chat counts as open while Orca does not answer, so that no second agent starts.
  const listed = await run<{ agents: { orcaSessionId?: string }[] }>(['agent', 'list']).catch(() => undefined)
  return !listed || listed.agents.some(({ orcaSessionId }) => orcaSessionId === chatId) ? { terminalId: null } : undefined
}

/** An agent that sleeps stays on Orca's list, but its terminal has ended. Without an answer from Orca it counts as open. */
const takesText = (terminalId: string, run: typeof orcaCommand) =>
  run<{ terminal?: { writable: boolean } }>(['terminal', 'show', '--terminal', terminalId]).then(
    ({ terminal }) => terminal?.writable !== false,
    ({ code }) => code !== 'terminal_handle_stale'
  )

/**
 * Gives the letter to the agent, and opens a closed agent again first. Throws the reason, fit to show, when it did not
 * arrive. An agent whose tool is still `connected` runs, also when Orca does not list it, so it is not opened again.
 */
export async function post(host: Host, saved: Saved, connected: boolean, run = orcaCommand) {
  const { ask, chatId, letter } = saved
  // `--retry-request` names this letter, so Orca types it once, also when we send it again.
  const once = ['--retry-request', letter!.id]
  const open = await findOpen(host, saved, run)
  const session = open || connected ? undefined : await resumable(host, ask)
  if (session) ask.agent.terminalId = await reopen(host, session, run)
  const terminalId = session ? ask.agent.terminalId : open?.terminalId
  let args: string[]
  if (terminalId) {
    if (ask.source === 'question-tool' && ask.agent.kind === 'claude') await closeQuestion(terminalId, ask.proposals[0], run)
    args = ['terminal', 'send', '--terminal', terminalId, '--text', letter!.text, '--enter', ...once]
  }
  // When the agent has ended, its terminal is a shell, and a shell would run the answer.
  else if (ask.agent.terminalId) throw new Error('The agent has ended, so nothing can read this answer.')
  else if (chatId) args = ['agent', 'send', chatId, letter!.text, ...once]
  else throw new Error('Needs You does not know the terminal of this agent.')

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run(args)
    } catch (error) {
      const { code, message } = error as OrcaError
      if (code !== 'no_answer' || attempt === 3) throw new Error(REASONS[code] ?? `Orca did not take the answer: ${message}`)
      await pause(attempt * 1000)
    }
  }
}

const reopening = new Map<string, Promise<string>>()

/** Opens a closed agent in its earlier conversation and returns its terminal. Two answers for one agent open it once. */
function reopen(host: Host, session: Session, run: typeof orcaCommand) {
  const { workspaceId, agent, sessionId } = session
  const start = async () => {
    // Orca starts a second agent when a person already opened this one by hand. Until its first message, Orca lists a
    // Codex like that without its session, so it may be this one.
    if ((await listAgents(host, workspaceId)).some((other) => other.agent === agent && !other.sessionId)) {
      throw new Error('An agent of the same kind is open in this workspace, and it may be this one. Send it a message or close it, then try again.')
    }
    const { terminalId } = await host.call('agent.resume', session).catch((error) => {
      throw new Error(`Orca did not open the agent again: ${error.message}`)
    })
    await ready(host, session, terminalId, run)
    return terminalId
  }
  const work = reopening.get(sessionId) ?? start().finally(() => reopening.delete(sessionId))
  reopening.set(sessionId, work)
  return work
}

/**
 * Waits until the agent is back in its earlier conversation. Without that conversation Claude leaves a shell, which
 * would run the answer, and Codex starts a new one, which knows nothing of the question.
 */
async function ready(host: Host, { workspaceId, sessionId }: Session, terminalId: string, run: typeof orcaCommand) {
  for (const end = Date.now() + READY_MS; Date.now() < end; await pause(250)) {
    const { wait } = await run<{ wait?: { satisfied: boolean; blockedReason?: string } }>(['terminal', 'wait', '--terminal', terminalId, '--for', 'tui-idle', '--timeout-ms', '5000'])
      .catch(() => ({ wait: undefined }))
    if (wait?.blockedReason) throw new Error(REASONS.agent_prompt_blocked)
    if (wait?.satisfied && (await listAgents(host, workspaceId)).some((agent) => agent.terminalId === terminalId && agent.sessionId === sessionId)) return
  }
  throw new Error('The agent did not open again with its earlier conversation. Its terminal can show why. Close that terminal, then try again.')
}

/**
 * Claude Code takes no text while its own question menu is open, so Escape closes that menu first.
 * It presses Escape only when this exact question and its choices are on the screen: never on a permission menu.
 */
async function closeQuestion(terminalId: string, question: Proposal, run: typeof orcaCommand) {
  const { terminal } = await run<{ terminal?: { tail?: string[] } }>(['terminal', 'read', '--terminal', terminalId, '--screen'])
  const screen = squash(terminal?.tail?.join('') ?? '')
  const from = screen.lastIndexOf(squash(question.text))
  const menu = from < 0 ? '' : screen.slice(from)
  if (!question.alternatives.every(({ text }) => menu.includes(squash(text))) || !menu.includes('esctocancel')) return
  await run(['terminal', 'send', '--terminal', terminalId, '--text', '\u001b'])
  await pause(1000)
}
