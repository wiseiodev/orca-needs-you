import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Socket } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { AskContent } from './protocol.ts'

/** What server/server.mjs says when it connects. */
export type Hello = { client: string; cwd: string; terminalId: string | null; workspaceId: string | null; chatId: string | null }
export type NewAsk = { id: string; content: AskContent; session: string | null; hold: boolean }
type Reply = { text: string; answered: boolean }
export type Handlers = {
  ask(hello: Hello, ask: NewAsk): Promise<{ id: string; answer?: string }>
  check(id: string): Promise<Reply>
  withdraw(id: string): Promise<Reply>
  received(id: string): void
  /** The tool call ended without the answer. */
  left(id: string): void
}

type Message = { type: 'hello' | 'ask' | 'check' | 'withdraw' | 'received' | 'left'; call?: number } & Hello & NewAsk
const RECEIPT_MS = 5_000

/** The socket between this worker and the ask tool of each agent. */
export class Link {
  private sockets = new Map<Socket, { asks: Set<string>; holds: Set<string> }>()
  private receipts = new Map<string, () => void>()
  private server = createServer((socket) => this.accept(socket))
  private handlers: Handlers

  constructor(handlers: Handlers) {
    this.handlers = handlers
  }

  /** Puts the ask tool where the manifest's command looks for it, then listens. */
  async open() {
    const folder = join(homedir(), '.orca', 'needs-you')
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    chmodSync(folder, 0o700)
    const file = join(folder, 'server.mjs')
    writeFileSync(`${file}.new`, readFileSync(new URL('../server/server.mjs', import.meta.url)), { mode: 0o600 })
    renameSync(`${file}.new`, file)
    const path = join(folder, 'worker.sock')
    // A socket file stays behind after a crash, and nobody can listen on it again.
    rmSync(path, { force: true })
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(path, resolve)
    })
  }

  close() {
    this.server.close()
    for (const socket of this.sockets.keys()) socket.destroy()
  }

  /** The agent that asked this is still there. */
  isConnected = (id: string) => [...this.sockets.values()].some(({ asks }) => asks.has(id))

  /** Gives the answer to a waiting tool call. False when no call took it. */
  hand(id: string, text: string, expected: boolean): Promise<boolean> {
    const holder = [...this.sockets].find(([, { holds }]) => holds.has(id))?.[0]
    // After a restart of this worker the call needs a moment to come back.
    if (!holder && !expected) return Promise.resolve(false)
    return new Promise((resolve) => {
      const finish = (taken: boolean) => {
        clearTimeout(timer)
        this.receipts.delete(id)
        resolve(taken)
      }
      const timer = setTimeout(() => finish(false), RECEIPT_MS)
      this.receipts.set(id, () => finish(true))
      if (holder) this.write(holder, { answer: id, text })
    })
  }

  private write(socket: Socket, message: unknown) {
    socket.write(`${JSON.stringify(message)}\n`)
  }

  private accept(socket: Socket) {
    const mine = { asks: new Set<string>(), holds: new Set<string>() }
    this.sockets.set(socket, mine)
    let hello: Hello
    socket.setEncoding('utf8')
    socket.on('error', () => socket.destroy())
    socket.on('close', () => this.sockets.delete(socket))
    createInterface({ input: socket }).on('line', async (line) => {
      let message: Message
      try {
        message = JSON.parse(line)
      } catch {
        return socket.destroy()
      }
      const { type, id, call } = message
      try {
        if (type === 'hello') hello = message
        else if (type === 'received') {
          mine.holds.delete(id)
          this.receipts.get(id)?.()
          this.handlers.received(id)
        } else if (type === 'left') {
          mine.holds.delete(id)
          this.handlers.left(id)
        } else if (type === 'ask') {
          const result = await this.handlers.ask(hello, message)
          mine.asks.add(result.id)
          if (message.hold && !result.answer) mine.holds.add(result.id)
          this.write(socket, { call, result })
        } else this.write(socket, { call, result: await this.handlers[type](id) })
      } catch (error) {
        this.write(socket, { call, problem: `Needs You could not do this: ${(error as Error).message}` })
      }
    })
  }
}
