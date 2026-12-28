import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Letter, Saved } from './inbox.ts'
import { listAgents, resumable, running, type Session } from './places.ts'
import type { Proposal } from './protocol.ts'

/** On Linux `orca` is a screen reader, so Orca calls its command `orca-ide` there. */
const COMMAND = process.platform === 'darwin' ? '/Applications/Orca.app/Contents/Resources/bin/orca' : 'orca-ide'
const READY_MS = 30_000
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))
const squash = (text: string) => text.replace(/\s+/g, '')

export class OrcaError extends Error {
  code: string
  /** Orca's own id for a request whose reply got lost. With it, Orca repeats the reply and does nothing twice. */
  request?: string
  constructor(code: string, message: string, request?: string) {
    super(message)
    this.code = code
    this.request = request
  }
}

/** Runs the `orca` command that belongs to this app. */
export function orcaCommand<T = unknown>(args: string[], timeout = 20_000): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(process.env.ORCA_CLI_COMMAND || COMMAND, [...args, '--json'], { timeout, maxBuffer: 16 * 1024 * 1024 }, (failure, stdout) => {
      try {
        const { ok, result, error } = JSON.parse(stdout)
        if (ok) resolve(result as T)
        else {
          const { orchestrationRequestId, requestSent } = error?.data ?? {}
          reject(new OrcaError(error?.code ?? 'unknown', error?.message ?? 'Orca gave no reason.', requestSent === false ? undefined : orchestrationRequestId))
        }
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
  agent_unknown: 'Orca no longer has the chat of this agent.',
  no_answer: 'Orca did not answer. Try again.'
}
const UNSURE = 'Orca cannot tell whether this answer arrived. Look at the agent’s chat, and try again only if the answer is not there.'
const reason = ({ code, message }: OrcaError) => new Error(REASONS[code] ?? `Orca did not take the answer: ${message}`)

/** Where the agent of a question reads now: its terminal, or its chat when there is none. Undefined when it is closed. */
export async function findOpen(host: Host, saved: Saved, run = orcaCommand): Promise<{ terminalId: string | null } | undefined> {
  const { ask } = saved
  const agents = await running(host, ask)
  if (agents.length && !(await resumable(host, ask))) return { terminalId: agents[0].terminalId ?? ask.agent.terminalId }
  for (const { terminalId } of agents) if (terminalId && (await takesText(terminalId, run))) return { terminalId }
  const chatId = agents.length ? null : await findChat(saved, run)
  if (!chatId) return
  // A chat counts as open while Orca does not answer.
  const listed = await run<{ agents: { orcaSessionId?: string; kind: string }[] }>(['agent', 'list']).catch(() => undefined)
  return !listed || listed.agents.some(({ orcaSessionId, kind }) => orcaSessionId === chatId && kind === 'chat') ? { terminalId: null } : undefined
}

/** The chat of an agent without a terminal. Codex tells its tools only its own session, and Orca refuses that one with the name of the chat. */
async function findChat(saved: Saved, run: typeof orcaCommand) {
  const { terminalId, sessionId } = saved.ask.agent
  if (!saved.chatId && !terminalId && sessionId) {
    saved.chatId = await run(['agent', 'show', sessionId]).then(
      () => null,
      (error: OrcaError) => {
        if (['no_answer', 'runtime_unavailable', 'runtime_timeout'].includes(error.code)) throw reason(error)
        return /orca_session_id:([\w-]+)/.exec(error.message)?.[1] ?? null
      }
    )
  }
  return saved.chatId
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
 * `keep` saves the letter while it is on its way.
 */
export async function post(host: Host, saved: Saved, connected: boolean, keep: () => Promise<unknown>, run = orcaCommand) {
  const { ask, letter } = saved
  const open = await findOpen(host, saved, run)
  const session = open || connected ? undefined : await resumable(host, ask)
  if (session) ask.agent.terminalId = await reopen(host, session, run)
  const terminalId = session ? ask.agent.terminalId : open?.terminalId
  if (!terminalId) {
    // When the agent has ended, its terminal is a shell, and a shell would run the answer.
    if (ask.agent.terminalId) throw new Error('The agent has ended, so nothing can read this answer.')
    const chatId = await findChat(saved, run)
    if (!chatId) throw new Error('Needs You does not know the terminal of this agent.')
    return sendToChat(chatId, letter!, keep, run)
  }
  if (ask.source === 'question-tool' && ask.agent.kind === 'claude') await closeQuestion(terminalId, ask.proposals[0], run)
  for (let attempt = 1; ; attempt += 1) {
    try {
      // `--retry-request` names this letter, so Orca types it once, also when we send it again.
      return await run(['terminal', 'send', '--terminal', terminalId, '--text', letter!.text, '--enter', '--retry-request', letter!.id])
    } catch (error) {
      if ((error as OrcaError).code !== 'no_answer' || attempt === 3) throw reason(error as OrcaError)
      await pause(attempt * 1000)
    }
  }
}

/**
 * Sends the letter to a chat. A chat takes no id of ours: only with the id that Orca gave for a lost reply can the letter
 * go out again and arrive once. Without that id only the person sends it again.
 */
async function sendToChat(chatId: string, letter: Letter, keep: () => Promise<unknown>, run: typeof orcaCommand) {
  for (let attempt = 1; ; attempt += 1) {
    const { request } = letter
    // This worker stopped during the send.
    if (request === null) {
      delete letter.request
      throw new Error(UNSURE)
    }
    letter.request ??= null
    await keep()
    try {
      // Orca itself gives up after 60 seconds, and only then names the request whose reply got lost.
      return await run(['agent', 'send', chatId, letter.text, ...(request ? ['--retry-request', request] : [])], 75_000)
    } catch (error) {
      const { code, request: given = code === 'no_answer' ? request : undefined } = error as OrcaError
      if (given) letter.request = given
      else delete letter.request
      if (!given) throw code === 'no_answer' || code === 'retry_not_replayable' ? new Error(UNSURE) : reason(error as OrcaError)
      if (attempt === 3) throw new Error(REASONS.no_answer)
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
