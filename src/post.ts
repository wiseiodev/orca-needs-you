import { execFile } from 'node:child_process'
import type { OrcaWorkerApi } from 'orca/worker'
import type { Saved } from './inbox.ts'
import { running } from './places.ts'
import type { Proposal } from './protocol.ts'

/** On Linux `orca` is a screen reader, so Orca calls its command `orca-ide` there. */
const COMMAND = process.platform === 'darwin' ? '/Applications/Orca.app/Contents/Resources/bin/orca' : 'orca-ide'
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

const REASONS: Record<string, string> = {
  agent_prompt_blocked: 'The agent shows a menu that only you can answer. Open the terminal, answer it there, then try again.',
  terminal_handle_stale: 'The agent’s terminal is closed.',
  no_answer: 'Orca did not answer. Try again.'
}

/** Types the letter into the agent's terminal or chat. Throws the reason, fit to show, when it did not arrive. */
export async function post(host: OrcaWorkerApi['host'], { ask, chatId, letter }: Saved, run = orcaCommand) {
  const { kind } = ask.agent
  // `--retry-request` names this letter, so Orca types it once, also when we send it again.
  const once = ['--retry-request', letter!.id]
  let args: string[]
  if (ask.agent.terminalId) {
    // When the agent has ended, its terminal is a shell, and a shell would run the answer.
    const agent = await running(host, ask)
    if (!agent) throw new Error('The agent has ended, so nothing can read this answer.')
    const terminalId = agent.terminalId ?? ask.agent.terminalId
    if (ask.source === 'question-tool' && kind === 'claude') await closeQuestion(terminalId, ask.proposals[0], run)
    args = ['terminal', 'send', '--terminal', terminalId, '--text', letter!.text, '--enter', ...once]
  } else if (chatId) args = ['agent', 'send', chatId, letter!.text, ...once]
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
