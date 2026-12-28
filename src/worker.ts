import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { Inbox, isLive, isOpen, refuse, type Saved } from './inbox.ts'
import { Link } from './link.ts'
import { findWorkspace, isLocal, listAgents, listWorkspaces, locate, needsPerson, running, type Origin } from './places.ts'
import { orcaCommand, post } from './post.ts'
import type { Ask, AskContent, AskFile } from './protocol.ts'
import { isQuestionTool, readQuestions } from './questions.ts'

const PAGE = '.needs-you/Needs You.needs-you'
/** A menu that opens and closes at once is not worth a line on the list. */
const SETTLE_MS = 3_000
const ROUND_MS = 60_000
const TERMINAL_LINES = 12
const PICTURES: Record<string, string> = { '.png': 'png', '.jpg': 'jpeg', '.jpeg': 'jpeg', '.gif': 'gif', '.webp': 'webp', '.svg': 'svg+xml' }
const PICTURE_LIMIT = 700_000

let stop = () => {}
export const deactivate = () => stop()

export default async function activate(orca: OrcaWorkerApi) {
  const { host } = orca
  const settling = new Map<string, ReturnType<typeof setTimeout>>()
  const missing = new Set<string>()
  const attempt = (work: Promise<unknown>) => void work.catch((error) => orca.log(String(error?.message ?? error)))

  const inbox = new Inbox(
    orca.storage,
    async (saved) => {
      if (!(await link.hand(saved.ask.id, saved.letter!.text, !!saved.held))) await post(host, saved)
    },
    (ids) => {
      const { open, blocking } = inbox.counts()
      orca.panels.post('asks.changed', { ids, open, blocking })
      attempt(host.call('statusBar.update', {
        id: 'count',
        text: open ? `Needs You ${open}` : 'Needs You',
        tone: blocking ? 'warning' : open ? 'accent' : 'neutral',
        tooltip: open ? `${open} open, ${blocking} ${blocking === 1 ? 'agent waits' : 'agents wait'}` : 'Nothing waits for you'
      }))
    }
  )

  /** Puts a question on the list, with the place and the agent that Orca knows. */
  async function add(origin: Origin, source: Ask['source'], content: (task: string) => AskContent, extra: Partial<Saved> & { id?: string } = {}) {
    const { task, waits: _, ...place } = await locate(host, origin)
    const { id = randomBytes(5).toString('hex'), ...rest } = extra
    const ask: Ask = { ...content(task ?? 'The agent did not say.'), ...place, id, source, askedAt: Date.now(), state: 'open' }
    return inbox.add({ chatId: null, ...rest, ask })
  }

  /** Answered, and too late for undo. */
  const isReady = ({ ask, letter }: Saved) => ask.state === 'answered' && !!letter && (ask.answer!.heldUntil ?? 0) <= Date.now()
  const unknown = (id: string) => ({ text: `Needs You has no question with the id ${id}.`, answered: false })

  const link = new Link({
    async ask(hello, { id, content, session, hold }) {
      const { saved, isNew } = await add({ ...hello, kind: hello.client, sessionId: session }, 'tool', () => content, { id, chatId: hello.chatId, held: hold })
      const { ask, letter } = saved
      // Orca itself tells the person when an agent waits in its terminal. A tool call that waits looks like work.
      if (isNew && ask.blocking) attempt(host.call('notifications.show', { title: `${ask.project.name} needs you`, body: ask.title }))
      return { id: ask.id, ...(isReady(saved) ? { answer: letter!.text } : {}) }
    },
    async check(id) {
      const saved = inbox.get(id)
      if (saved?.ask.source !== 'tool') return unknown(id)
      if (isReady(saved)) return { text: saved.letter!.text, answered: true }
      if (saved.ask.state === 'withdrawn') return { text: 'You withdrew this question.', answered: false }
      return { text: 'There is no answer yet. End your turn or do other work. The answer arrives by itself.', answered: false }
    },
    async withdraw(id) {
      const saved = inbox.get(id)
      if (saved?.ask.source !== 'tool') return unknown(id)
      if (isReady(saved)) return { text: `The person already answered.\n${saved.letter!.text}`, answered: true }
      if (isLive(saved)) await inbox.end(saved, 'withdrawn')
      return { text: 'The question is off the list.', answered: false }
    },
    received: (id) => attempt(inbox.received(id)),
    left: (id) => {
      const saved = inbox.get(id)
      if (saved) saved.held = false
    }
  })

  // Agents that wait in their terminal: with their own question tool, or without words.

  const inTerminal = (terminalId: string) => inbox.find((saved) => saved.ask.agent.terminalId === terminalId && saved.ask.source !== 'tool' && isLive(saved))

  orca.hooks.on('agent.tool.before', ({ agent, workspaceId, terminalId, tool, input, callId }) => {
    // The agent waits for this hook, so the work happens after it.
    if (!terminalId || !isQuestionTool(tool)) return
    const content = readQuestions(input)
    if (content) attempt(add({ kind: agent, workspaceId, terminalId, sessionId: null }, 'question-tool', (task) => ({ ...content, task }), { callId }))
  })
  orca.hooks.on('agent.tool.after', ({ terminalId, tool, callId }) => {
    if (!terminalId || !isQuestionTool(tool)) return
    for (const saved of inTerminal(terminalId)) {
      if (saved.ask.source === 'question-tool' && isOpen(saved) && saved.callId === callId) attempt(inbox.answeredThere(saved))
    }
  })

  function settleSoon(terminalId: string, workspaceId: string | null) {
    clearTimeout(settling.get(terminalId))
    settling.set(terminalId, setTimeout(() => {
      settling.delete(terminalId)
      attempt(settle(terminalId, workspaceId))
    }, SETTLE_MS))
  }
  async function settle(terminalId: string, workspaceId: string | null) {
    const origin = { kind: 'unknown', workspaceId, terminalId, sessionId: null }
    const { waits, agent } = await locate(host, origin)
    const known = inTerminal(terminalId)
    if (!waits) {
      for (const saved of known.filter(isOpen)) await (saved.ask.source === 'terminal' ? inbox.remove(saved.ask.id) : inbox.answeredThere(saved))
    } else if (!known.length) {
      const code = (await readTerminal(terminalId)).join('\n')
      await add({ ...origin, kind: agent.kind }, 'terminal', (task) => ({
        task,
        title: 'Agent waiting in terminal',
        recommended: '',
        waiting: 'The agent stopped and left no question. Its last lines can tell you why.',
        blocking: true,
        evidence: [{ label: 'Latest terminal output', code }],
        proposals: []
      }))
    }
  }
  async function readTerminal(terminalId: string) {
    const { lines } = await host.call('terminal.read', { terminalId, maxLines: 80 })
    // The frames that a terminal program draws say nothing.
    return lines.map((line) => line.trimEnd()).filter((line) => /[^\s\u2500-\u259f]/.test(line)).slice(-TERMINAL_LINES)
  }

  orca.events.on('agent.status.changed', ({ terminalId, workspaceListId, workspaceId, state }) => {
    if (!terminalId) return
    if (state === 'blocked' || state === 'waiting' || inTerminal(terminalId).some(isOpen)) settleSoon(terminalId, workspaceListId ?? workspaceId)
  })

  /** Finds agents that waited before this worker started. */
  async function findWaiting() {
    const { workspaces } = await host.call('workspace.list', { includeStatus: true })
    for (const { id } of workspaces.filter(({ status }) => status?.state === 'permission')) {
      for (const agent of await listAgents(host, id)) if (agent.terminalId && needsPerson(agent)) settleSoon(agent.terminalId, id)
    }
  }

  async function isThere({ ask, chatId }: Saved) {
    if (link.isConnected(ask.id)) return true
    if (ask.agent.terminalId || ask.agent.sessionId) return !!(await running(host, ask))
    if (!chatId) return false
    const { agents } = await orcaCommand<{ agents: { orcaSessionId?: string }[] }>(['agent', 'list'])
    return agents.some(({ orcaSessionId }) => orcaSessionId === chatId)
  }
  /** Marks a question as gone when its agent was away in two rounds. */
  async function round() {
    for (const saved of inbox.find(isOpen)) {
      const { id, source } = saved.ask
      if (await isThere(saved)) missing.delete(id)
      else if (!missing.has(id)) missing.add(id)
      else {
        missing.delete(id)
        await (source === 'terminal' ? inbox.remove(id) : inbox.end(saved, 'gone'))
      }
    }
  }

  // What the screens ask for.

  /** The workspace of a question, and the full path of a file that the question names. */
  async function fileOf({ id, path }: { id: string; path: string }) {
    const { ask } = inbox.need(id)
    const proofs = [...(ask.evidence ?? []), ...ask.proposals.flatMap(({ evidence }) => evidence ?? [])]
    if (!proofs.some((proof) => proof.path === path || proof.image === path)) throw refuse('invalid_params', 'This question does not name that file.')
    const workspace = findWorkspace(await listWorkspaces(host), ask.workspace.id)
    if (!workspace) throw refuse('unavailable', 'The workspace of this question is gone.')
    return { workspace, full: isAbsolute(path) ? path : join(workspace.path, path) }
  }

  orca.panels.handle('asks.list', () => ({ asks: inbox.list() }))
  orca.panels.handle('asks.get', ({ id }) => ({ ask: inbox.get(id)?.ask ?? null }))
  orca.panels.handle('asks.answer', async (input) => ({ ask: await inbox.answer(input) }))
  orca.panels.handle('asks.undo', async ({ id }) => ({ ask: await inbox.undo(id) }))
  orca.panels.handle('asks.retry', async ({ id }) => ({ ask: await inbox.retry(id) }))
  orca.panels.handle('asks.snooze', async ({ id, until }) => ({ ask: await inbox.snooze(id, until) }))
  orca.panels.handle('asks.dismiss', async ({ id }) => {
    await inbox.dismiss(id)
    return null
  })
  orca.panels.handle('page.open', async ({ id }) => {
    const { ask } = inbox.need(id)
    const [context, workspaces] = await Promise.all([host.call('workspace.readContext'), listWorkspaces(host)])
    // The page opens beside the work that is in front of the person.
    const workspace = [context?.workspaceId, ask.workspace.id].map((known) => findWorkspace(workspaces, known)).find((found) => found && isLocal(found))
    if (!workspace) throw refuse('unavailable', 'Open a workspace on this computer first.')
    const file = join(workspace.path, PAGE)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(join(dirname(file), '.gitignore'), '*\n')
    writeFileSync(file, `${JSON.stringify({ ask: id } satisfies AskFile)}\n`)
    await host.call('editor.open', { workspaceId: workspace.id, path: PAGE })
    return null
  })
  orca.panels.handle('terminal.show', async ({ id }) => {
    const { agent, workspace } = inbox.need(id).ask
    // An agent in Orca's chat has no terminal. Its workspace shows the chat.
    if (agent.terminalId) await host.call('terminal.focus', { terminalId: agent.terminalId })
    else await host.call('workspace.open', { workspaceId: workspace.id })
    return null
  })
  orca.panels.handle('terminal.read', async ({ id }) => {
    const { terminalId } = inbox.need(id).ask.agent
    if (!terminalId) throw refuse('unavailable', 'This agent has no terminal.')
    return { lines: await readTerminal(terminalId) }
  })
  orca.panels.handle('evidence.open', async (input) => {
    const { workspace, full } = await fileOf(input)
    const path = relative(workspace.path, full)
    if (path.startsWith('..')) throw refuse('unavailable', 'This file is outside the workspace, so Orca cannot open it here.')
    await host.call('editor.open', { workspaceId: workspace.id, path })
    return null
  })
  orca.panels.handle('evidence.image', async (input) => {
    const { workspace, full } = await fileOf(input)
    const type = PICTURES[extname(full).toLowerCase()]
    if (!type || !isLocal(workspace)) throw refuse('unavailable', 'Needs You cannot show this picture.')
    const file = statSync(full, { throwIfNoEntry: false })
    if (!file?.isFile()) throw refuse('unavailable', 'This picture no longer exists.')
    if (file.size > PICTURE_LIMIT) throw refuse('unavailable', 'This picture is too large to show here.')
    return { dataUrl: `data:image/${type};base64,${readFileSync(full).toString('base64')}` }
  })

  orca.commands.register('open', async () => {
    const { plugins } = await orcaCommand<{ plugins: { pluginKey: string }[] }>(['plugin', 'list'])
    const key = plugins.find(({ pluginKey }) => pluginKey.endsWith('.needs-you'))?.pluginKey
    if (!key) throw new Error('Orca does not list Needs You.')
    await orcaCommand(['plugin', 'open', key, '--panel', 'inbox'])
  })

  await inbox.load()
  await link.open()
  attempt(findWaiting())
  const rounds = setInterval(() => attempt(round()), ROUND_MS)
  stop = () => {
    clearInterval(rounds)
    for (const timer of settling.values()) clearTimeout(timer)
    inbox.stop()
    link.close()
  }
}
