// The one contract between the worker and the screens: the sidebar panel and the decision page.
// Screens call `orca.plugin.request(name, input)` and listen with `orca.plugin.on(event, handler)`.

export type Evidence = {
  label: string
  /** A file, relative to the workspace or absolute. `evidence.open` shows it in Orca. */
  path?: string
  line?: number
  url?: string
  /** A picture file. A screen has no file access: `evidence.image` returns it as a data URL. */
  image?: string
  code?: string
}

export type Alternative = { id: string; text: string; result: string; cost?: string }

export type Proposal = {
  n: number
  text: string
  why?: string
  evidence?: Evidence[]
  /** `a` is the recommendation. */
  alternatives: Alternative[]
  /** The person may pick more than one. The pick then holds the letters with commas: `a,c`. */
  multiple?: boolean
}

/** The part of a question that the agent writes. */
export type AskContent = {
  task: string
  title: string
  recommended: string
  now?: string
  found?: string
  waiting?: string
  blocking: boolean
  evidence?: Evidence[]
  proposals: Proposal[]
  decisions?: string[]
  doneWhen?: string[]
}

export type AskState = 'open' | 'snoozed' | 'answered' | 'withdrawn' | 'gone'

export type Answer = {
  action: 'go' | 'revise' | 'reply'
  picks: Record<number, string>
  notes: Record<number, string>
  note: string
  at: number
  delivered: 'waiting' | 'yes' | 'failed'
  /** Until this time `asks.undo` takes the answer back. The worker sends it after this time. */
  heldUntil?: number
  /** Why the delivery failed, in plain words. Only with `failed`. */
  problem?: string
}

export type Ask = AskContent & {
  id: string
  project: { id: string; name: string }
  workspace: { id: string; name: string; branch: string | null }
  agent: { kind: string; title: string | null; terminalId: string | null; sessionId: string | null }
  /** Our ask tool, the agent's own question tool, or an agent that only stopped and waits. */
  source: 'tool' | 'question-tool' | 'terminal'
  askedAt: number
  state: AskState
  /** The agent is closed. An answer opens it again with its earlier conversation, and `asks.dismiss` removes the question. */
  reopens?: true
  snoozedUntil?: number
  answer?: Answer
}

export type AnswerInput = {
  id: string
  /** `go` accepts everything as recommended. `revise` has another pick or a note. `reply` is free text. */
  action: Answer['action']
  picks?: Record<number, string>
  notes?: Record<number, string>
  note?: string
  /** How long `asks.undo` can take the answer back. The default is 0 and the most is 30,000. */
  holdMs?: number
}

/** The decision page opens a file with this content. The page asks the worker for the rest. `at` is new each time. */
export type AskFile = { ask: string; at: number }

type Id = { id: string }

// A failed request rejects with an Error that carries `code`:
// `invalid_params` (the input is wrong), `conflict` (the question is no longer open),
// `unavailable` (Orca cannot do this now) or `action_failed`. The message is fit to show.
export type Requests = {
  /** Every question that a screen may show, blocking first, then newest. Closed ones stay for a day. */
  'asks.list': { output: { asks: Ask[] } }
  'asks.get': { input: Id; output: { ask: Ask | null } }
  'asks.answer': { input: AnswerInput; output: { ask: Ask } }
  /** Takes a held answer back. `conflict` when it is already on its way. */
  'asks.undo': { input: Id; output: { ask: Ask } }
  /** Sends an answer again after its delivery failed. */
  'asks.retry': { input: Id; output: { ask: Ask } }
  /** `until: null` wakes the question now. */
  'asks.snooze': { input: Id & { until: number | null }; output: { ask: Ask } }
  /** Removes a question that is answered, withdrawn or gone, or whose agent is closed, from the list. */
  'asks.dismiss': { input: Id; output: null }
  /** Opens the decision page with this question. One page serves every question. */
  'page.open': { input: Id; output: null }
  /** Shows the agent's terminal and puts the cursor in it. */
  'terminal.show': { input: Id; output: null }
  /** `path` is the `path` or `image` of an evidence entry of this question. */
  'evidence.open': { input: Id & { path: string }; output: null }
  'evidence.image': { input: Id & { path: string }; output: { dataUrl: string } }
}

export type Events = {
  /** Something changed. Call `asks.list` or `asks.get` again. `open` is the count in the status bar. */
  'asks.changed': { ids: string[]; open: number; blocking: number }
}

declare module 'orca' {
  interface PluginRequests extends Requests {}
  interface PluginPanelEvents extends Events {}
}
