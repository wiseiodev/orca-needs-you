// Stands in for Orca so that a screen runs in a plain browser. In Orca it does nothing.
//
// mock/index.html shows how. Questions, answers and drafts stay in the browser, so that they survive a reload as in
// Orca. `?reset` in the address starts again, and `?theme=dark` or `?theme=light` sets the theme.
import { sampleAsks } from './samples.js'

const THEMES = {
  light: { background: '#ffffff', foreground: '#0a0a0a', card: '#ffffff', muted: '#f5f5f5', 'muted-foreground': '#6b6b6b', accent: '#f0f0f0', border: '#e5e5e5', input: '#e5e5e5', ring: '#8a8a8a', primary: '#171717', 'primary-foreground': '#fafafa', destructive: '#c62828', 'destructive-foreground': '#ffffff' },
  dark: { background: '#0a0a0a', foreground: '#fafafa', card: '#171717', muted: '#262626', 'muted-foreground': '#a1a1a1', accent: '#2c2c2c', border: '#2e2e2e', input: '#3a3a3a', ring: '#8a8a8a', primary: '#e5e5e5', 'primary-foreground': '#171717', destructive: '#ff6568', 'destructive-foreground': '#0a0a0a' }
}

const fail = (code, message) => Object.assign(new Error(message), { code, retryable: false })

/** @param {{ name?: string, asks?: import('../src/protocol').Ask[], failing?: boolean, deliverMs?: number }} [options] */
export function installMockHost(options = {}) {
  if (globalThis.orca) return globalThis.orca
  const address = new URLSearchParams(location.search)
  const store = `needs-you/${options.name ?? 'samples'}/`
  const keys = () => Object.keys(localStorage).filter((key) => key.startsWith(store)).map((key) => key.slice(store.length))
  const read = (key) => JSON.parse(localStorage.getItem(store + key))
  const write = (key, value) => localStorage.setItem(store + key, JSON.stringify(value))
  if (address.has('reset')) for (const key of keys()) localStorage.removeItem(store + key)
  const asks = read('asks') ?? structuredClone(options.asks ?? sampleAsks())
  const timers = new Map()
  const listeners = new Map()
  const on = (event, handler) => {
    const set = listeners.get(event) ?? listeners.set(event, new Set()).get(event)
    set.add(handler)
    return { dispose: () => set.delete(handler) }
  }
  const emit = (event, payload) => listeners.get(event)?.forEach((handler) => handler(payload))
  const waiting = () => asks.filter((ask) => ask.state === 'open')
  const changed = (...ids) => {
    write('asks', asks)
    emit('asks.changed', { ids, open: waiting().length, blocking: waiting().filter((ask) => ask.blocking).length })
  }
  const find = (id) => asks.find((ask) => ask.id === id) ?? (() => { throw fail('conflict', 'This question is no longer there.') })()
  const after = (id, ms, run) => {
    clearTimeout(timers.get(id))
    timers.set(id, setTimeout(() => { timers.delete(id); run(); changed(id) }, ms))
  }
  const deliver = (ask, hold = 0) => after(ask.id, hold, () => {
    delete ask.answer.heldUntil
    after(ask.id, options.deliverMs ?? 700, () => {
      ask.answer.delivered = options.failing ? 'failed' : 'yes'
      if (!options.failing) delete ask.reopens
      else ask.answer.problem = 'The terminal did not take the text. The agent shows a menu.'
    })
  })
  const order = (a, b) => Number(b.blocking) - Number(a.blocking) || b.askedAt - a.askedAt

  const handlers = {
    'asks.list': () => ({ asks: asks.toSorted(order) }),
    'asks.get': ({ id }) => ({ ask: asks.find((ask) => ask.id === id) ?? null }),
    'asks.answer': ({ id, action, picks = {}, notes = {}, note = '', holdMs = 0 }) => {
      const ask = find(id)
      if (!['open', 'snoozed'].includes(ask.state)) throw fail('conflict', 'This question is already closed.')
      ask.state = 'answered'
      ask.answer = { action, picks, notes, note, at: Date.now(), delivered: 'waiting', ...(holdMs ? { heldUntil: Date.now() + holdMs } : {}) }
      deliver(ask, holdMs)
      return { ask }
    },
    'asks.undo': ({ id }) => {
      const ask = find(id)
      if (!ask.answer?.heldUntil) throw fail('conflict', 'The answer is already on its way.')
      clearTimeout(timers.get(id))
      ask.state = 'open'
      delete ask.answer
      return { ask }
    },
    'asks.retry': ({ id }) => {
      const ask = find(id)
      ask.answer.delivered = 'waiting'
      delete ask.answer.problem
      deliver(ask)
      return { ask }
    },
    'asks.snooze': ({ id, until }) => {
      const ask = find(id)
      ask.state = until === null ? 'open' : 'snoozed'
      if (until === null) delete ask.snoozedUntil
      else ask.snoozedUntil = until
      return { ask }
    },
    'asks.dismiss': ({ id }) => { asks.splice(asks.indexOf(find(id)), 1); return null },
    'page.open': ({ id }) => {
      address.set('surface', 'page')
      address.set('ask', find(id).id)
      address.delete('reset')
      location.search = address
      return null
    },
    'terminal.show': () => null,
    'evidence.open': () => null,
    'evidence.image': async () => ({ dataUrl: `data:image/svg+xml,${encodeURIComponent(await (await fetch(new URL('route.svg', import.meta.url))).text())}` })
  }
  const reading = new Set(['asks.list', 'asks.get', 'evidence.image', 'terminal.show', 'evidence.open', 'page.open'])
  const document = { version: 1, readOnly: false, content: { kind: 'text', text: JSON.stringify({ ask: address.get('ask'), at: address.get('ask') ?? 'first' }) } }

  const orca = {
    api: { major: 1, minor: 10 },
    locale: navigator.language,
    on,
    plugin: {
      on,
      request: async (name, input) => {
        const handler = handlers[name]
        if (!handler) throw fail('unknown_method', `The worker has no request "${name}".`)
        const output = structuredClone(await handler(input ?? {}))
        if (!reading.has(name)) queueMicrotask(() => changed(input.id))
        return output
      }
    },
    shell: { openExternal: async (url) => { console.info('Orca would open', url); return { opened: true } } },
    document: {
      get: async () => document,
      onDidChange: (handler) => { queueMicrotask(() => handler(document)); return on('editor.document', handler) },
      applyEdit: async () => null,
      getViewState: () => read('view'),
      setViewState: (view) => write('view', view)
    },
    storage: {
      get: async (key) => read(key),
      set: async (key, value) => write(key, value),
      delete: async (key) => localStorage.removeItem(store + key),
      keys: async () => keys()
    },
    // Only here: Orca sets the theme itself.
    switchTheme: () => setTheme(globalThis.document.documentElement.classList.contains('dark') ? 'light' : 'dark')
  }
  const setTheme = (colorScheme) => {
    const root = globalThis.document.documentElement
    root.classList.remove('light', 'dark')
    root.classList.add(colorScheme)
    for (const [name, value] of Object.entries(THEMES[colorScheme])) root.style.setProperty(`--orca-${name}`, value)
    root.style.setProperty('--orca-radius', '8px')
    root.style.setProperty('--orca-font-sans', 'system-ui, sans-serif')
    root.style.setProperty('--orca-font-mono', 'ui-monospace, monospace')
    emit('theme', { colorScheme })
  }
  const dark = matchMedia('(prefers-color-scheme: dark)')
  const asked = address.get('theme')
  setTheme(asked ?? (dark.matches ? 'dark' : 'light'))
  if (!asked) dark.addEventListener('change', () => setTheme(dark.matches ? 'dark' : 'light'))
  setInterval(() => {
    for (const ask of asks) if (ask.state === 'snoozed' && ask.snoozedUntil <= Date.now()) { ask.state = 'open'; delete ask.snoozedUntil; changed(ask.id) }
  }, 1000)
  globalThis.orca = orca
  return orca
}
