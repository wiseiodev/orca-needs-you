import { randomUUID } from 'node:crypto'
import type { OrcaWorkerApi } from 'orca/worker'
import { letter } from './letter.ts'
import type { Answer, AnswerInput, Ask } from './protocol.ts'

const DAY = 24 * 60 * 60_000
const LONGEST_TIMER = 2 ** 31 - 1
/** Orca passes at most 1 MiB to a screen. */
const LIST_LIMIT = 900_000

/** What the agent will read. Orca types a letter with the same id into a terminal only once. */
export type Letter = {
  id: string
  text: string
  /** Orca's id for a send to a chat whose reply got lost. `null` during a send, when nobody knows yet whether it arrived. */
  request?: string | null
}

export type Saved = {
  ask: Ask
  /** The agent's session in Orca's chat, which has no terminal. */
  chatId: string | null
  /** The call of the agent's own question tool. */
  callId?: string
  /** The agent's tool call still waits for the answer. */
  held?: boolean
  letter?: Letter
  closedAt?: number
}

export const refuse = (code: 'invalid_params' | 'conflict' | 'unavailable', message: string) => Object.assign(new Error(message), { code })
export const isOpen = ({ ask }: Saved) => ask.state === 'open' || ask.state === 'snoozed'
/** The person has not finished with it, or its answer did not arrive yet. */
export const isLive = (saved: Saved) => isOpen(saved) || (saved.ask.state === 'answered' && saved.ask.answer?.delivered !== 'yes')

/** Every question, in the plugin's own storage. Each change is saved before anything else happens. */
export class Inbox {
  private all = new Map<string, Saved>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  private stopped = false

  private storage: OrcaWorkerApi['storage']
  private deliver: (saved: Saved) => Promise<void>
  private changed: (ids: string[]) => void

  constructor(storage: Inbox['storage'], deliver: Inbox['deliver'], changed: Inbox['changed']) {
    this.storage = storage
    this.deliver = deliver
    this.changed = changed
  }

  async load() {
    for (const key of await this.storage.keys()) {
      if (!key.startsWith('ask:')) continue
      const saved = (await this.storage.get(key)) as unknown as Saved
      this.all.set(saved.ask.id, saved)
      this.arm(saved)
    }
    this.changed([])
  }

  /** A delivery that is under way still ends and is saved, but nothing new starts. The next worker goes on from there. */
  stop() {
    this.stopped = true
    for (const timer of this.timers.values()) clearTimeout(timer)
  }

  get = (id: string) => this.all.get(id)
  find = (test: (saved: Saved) => boolean) => [...this.all.values()].filter(test)

  /**
   * Adds a question. The same words of the same agent stay one question. Other words are another question, also with the
   * same title, so that an answer always belongs to what the person read.
   */
  async add(saved: Saved): Promise<{ saved: Saved; isNew: boolean }> {
    // An agent that was opened again has the same session in another terminal.
    const who = ({ ask, chatId }: Saved) => [ask.agent.terminalId, chatId, ask.agent.sessionId]
    const isSame = (other: Saved) => who(other).some((id, at) => !!id && id === who(saved)[at])
    const words = ({ ask }: Saved) => JSON.stringify([ask.title, ask.recommended, ask.now, ask.found, ask.waiting, ask.proposals])
    const mine = this.find((other) => isLive(other) && other.ask.source === saved.ask.source && isSame(other))
    const twin = this.get(saved.ask.id) ?? mine.find((other) => words(other) === words(saved))
    if (!twin) {
      await this.save(saved)
      for (const other of mine) if (isOpen(other) && other.ask.title === saved.ask.title) await this.end(other, 'withdrawn')
      return { saved, isNew: true }
    }
    twin.held = saved.held
    // An agent that was gone and comes back still wants its answer.
    if (twin.ask.state === 'gone') twin.ask.state = 'open'
    delete twin.ask.reopens
    await this.save(twin)
    return { saved: twin, isNew: false }
  }

  async answer(input: AnswerInput): Promise<Ask> {
    const saved = this.need(input.id)
    const { ask } = saved
    if (!isOpen(saved)) throw refuse('conflict', 'This question is no longer open.')
    const picks: Answer['picks'] = {}
    const notes: Answer['notes'] = {}
    const note = input.note?.trim() ?? ''
    if (input.action === 'reply' || ask.source === 'terminal') {
      if (input.action !== 'reply') throw refuse('invalid_params', 'This agent gave no choices. Write a reply.')
      if (!note) throw refuse('invalid_params', 'Write a reply first.')
    } else {
      for (const { n, alternatives, multiple } of ask.proposals) {
        const pick = input.picks?.[n] ?? (ask.recommended ? 'a' : '')
        const letters = pick.split(',')
        if (!letters.every((id) => alternatives.some((choice) => choice.id === id)) || (letters.length > 1 && !multiple)) {
          throw refuse('invalid_params', `Pick a choice for proposal ${n}.`)
        }
        picks[n] = pick
        const text = input.notes?.[n]?.trim()
        if (text) notes[n] = text
      }
    }
    const holdMs = Math.min(30_000, Math.max(0, input.holdMs ?? 0))
    const at = Date.now()
    ask.answer = { action: input.action, picks, notes, note, at, delivered: 'waiting', ...(holdMs ? { heldUntil: at + holdMs } : {}) }
    ask.state = 'answered'
    delete ask.snoozedUntil
    saved.letter = { id: randomUUID(), text: letter(ask, ask.answer) }
    await this.save(saved)
    return ask
  }

  async undo(id: string): Promise<Ask> {
    const saved = this.need(id)
    if ((saved.ask.answer?.heldUntil ?? 0) <= Date.now()) throw refuse('conflict', 'The answer is already on its way.')
    saved.ask.state = 'open'
    delete saved.ask.answer
    delete saved.letter
    await this.save(saved)
    return saved.ask
  }

  async retry(id: string): Promise<Ask> {
    const saved = this.need(id)
    const { answer } = saved.ask
    if (answer?.delivered !== 'failed') throw refuse('conflict', 'This answer did not fail.')
    answer.delivered = 'waiting'
    delete answer.problem
    await this.save(saved)
    return saved.ask
  }

  async snooze(id: string, until: number | null): Promise<Ask> {
    const saved = this.need(id)
    if (!isOpen(saved)) throw refuse('conflict', 'This question is no longer open.')
    if (until !== null && !(until > Date.now())) throw refuse('invalid_params', 'Choose a time that is still to come.')
    if (until === null) this.wake(saved.ask)
    else Object.assign(saved.ask, { state: 'snoozed', snoozedUntil: until })
    await this.save(saved)
    return saved.ask
  }

  /** The agent has the letter: from its tool call, or because it asked for it. */
  async received(id: string) {
    const saved = this.get(id)
    if (saved?.ask.state !== 'answered' || saved.ask.answer!.delivered === 'yes') return
    delete saved.ask.answer!.problem
    delete saved.ask.reopens
    saved.ask.answer!.delivered = 'yes'
    await this.close(saved)
  }

  /** The person answered in the agent's own terminal. */
  async answeredThere(saved: Saved) {
    saved.ask.state = 'answered'
    saved.ask.answer = { action: 'reply', picks: {}, notes: {}, note: 'You answered in the terminal.', at: Date.now(), delivered: 'yes' }
    await this.close(saved)
  }

  /** The agent of an open question closed and an answer can open it again, or it is back. */
  async setReopens(saved: Saved, reopens: boolean) {
    if (!isOpen(saved) || !!saved.ask.reopens === reopens) return
    if (reopens) {
      saved.ask.reopens = true
      delete saved.held
    } else delete saved.ask.reopens
    await this.save(saved)
  }

  async end(saved: Saved, state: 'withdrawn' | 'gone') {
    saved.ask.state = state
    delete saved.ask.snoozedUntil
    delete saved.ask.reopens
    await this.close(saved)
  }

  async remove(id: string) {
    clearTimeout(this.timers.get(id))
    this.timers.delete(id)
    this.all.delete(id)
    await Promise.all([this.storage.delete(`ask:${id}`), this.storage.delete(`draft:${id}`)])
    this.changed([id])
  }

  async dismiss(id: string) {
    const saved = this.need(id)
    if (isOpen(saved) && !saved.ask.reopens) throw refuse('conflict', 'This question still waits for an answer.')
    await this.remove(id)
  }

  need(id: string): Saved {
    const saved = this.get(id)
    if (!saved) throw refuse('invalid_params', 'This question is no longer on the list.')
    return saved
  }

  async save(saved: Saved) {
    const { id } = saved.ask
    const isNew = !this.all.has(id)
    this.all.set(id, saved)
    try {
      await this.storage.set(`ask:${id}`, saved as never)
    } catch (error) {
      if (isNew) this.all.delete(id)
      throw error
    }
    this.arm(saved)
    this.changed([id])
  }

  /** Saves a question during its delivery, without a next step. */
  keep = (saved: Saved) => this.storage.set(`ask:${saved.ask.id}`, saved as never)

  counts() {
    const open = this.find(({ ask }) => ask.state === 'open')
    return { open: open.length, blocking: open.filter(({ ask }) => ask.blocking).length }
  }

  /** Blocking first, then newest. What does not fit in one message shows up when others are answered. */
  list(): Ask[] {
    const rank = ({ ask }: Saved) => (ask.state === 'open' ? (ask.blocking ? 0 : 1) : 2)
    let size = 0
    return [...this.all.values()]
      .sort((one, two) => rank(one) - rank(two) || two.ask.askedAt - one.ask.askedAt)
      .map(({ ask }) => ask)
      .filter((ask) => (size += Buffer.byteLength(JSON.stringify(ask))) < LIST_LIMIT)
  }

  private close(saved: Saved) {
    saved.closedAt = Date.now()
    delete saved.held
    return this.save(saved)
  }

  private wake(ask: Ask) {
    ask.state = 'open'
    delete ask.snoozedUntil
  }

  /** The time of the next step that a question takes by itself. */
  private next({ ask, closedAt }: Saved): number | undefined {
    if (ask.state === 'open') return
    if (ask.state === 'snoozed') return ask.snoozedUntil
    if (ask.answer?.delivered === 'failed') return
    if (ask.answer?.delivered === 'waiting') return ask.answer.heldUntil ?? 0
    return (closedAt ?? 0) + DAY
  }

  private arm(saved: Saved) {
    const { id } = saved.ask
    clearTimeout(this.timers.get(id))
    const at = this.next(saved)
    if (at === undefined || this.stopped) return void this.timers.delete(id)
    this.timers.set(id, setTimeout(() => void this.step(saved), Math.min(LONGEST_TIMER, Math.max(0, at - Date.now()))))
  }

  private async step(saved: Saved) {
    const { ask } = saved
    const at = this.next(saved)
    if (at === undefined) return
    if (at > Date.now()) return this.arm(saved)
    if (ask.state === 'snoozed') {
      this.wake(ask)
      return this.save(saved)
    }
    if (ask.answer?.delivered !== 'waiting') return this.remove(ask.id)

    // From here on nobody can take it back. After a restart the same letter goes out again, with the same id.
    const { answer } = ask
    delete answer.heldUntil
    await this.keep(saved)
    this.changed([ask.id])
    try {
      await this.deliver(saved)
      await this.received(ask.id)
    } catch (error) {
      if (answer.delivered !== 'waiting') return
      answer.delivered = 'failed'
      answer.problem = (error as Error).message
      await this.save(saved)
    }
  }
}
