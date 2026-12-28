// The sidebar panel and the decision page. Both show the same questions. The panel lists them, and the page decides.
import { esc, inline, markdown } from './markdown.js'

const { orca } = globalThis
const surface = document.body.dataset.surface
const HOLD_MS = 8000
const $ = selector => document.querySelector(selector)
const paths = {
  inbox: 'M3 13 6 5h12l3 8v6H3zM3 13h5l2 3h4l2-3h5',
  check: 'm5 12 5 5 9-10',
  left: 'm14 6-6 6 6 6', right: 'm10 6 6 6-6 6', down: 'm6 9 6 6 6-6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  pause: 'M8 6v12M16 6v12', play: 'M7 5v14l11-7Z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  keys: 'M2 5h20v14H2zM5 9h.3m3 0h.3m3 0h.3m3 0h.3m3 0h.3M5 12h.3m3 0h.3m3 0h.3m3 0h.3m3 0h.3M8 15h8',
  note: 'M5 3h14v12l-6 6H5zM13 21v-6h6M8 8h8m-8 3h5',
  reply: 'M10 5 3 11l7 6v-4c5 0 8 1 11 6 0-8-4-11-11-11z',
  terminal: 'M3 4h18v16H3zM7 9l3 3-3 3m6 0h3',
  file: 'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
  branch: 'M6 3v12m0 0q0-4 6-4t6-4M8.5 18a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M20.5 5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',
  alert: 'M12 3 2 20h20ZM12 9v4m0 3v.5',
  close: 'M6 6l12 12M18 6 6 18', undo: 'M8 5 3 10l5 5M3 10h12a5 5 0 0 1 0 10h-3',
  expand: 'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6', trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  reopen: 'M20 12a8 8 0 1 1-2.5-5.8L20 8.5M20 3.5v5h-5',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1m2 4a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1'
}
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[key]}"/></svg>`
/** A color and a letter for each project. Both stay the same everywhere. */
const projectMark = ({project}) => {
  const color = [...project.id].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 9973, 7) % 4
  return `<i class="mark p${color}" aria-hidden="true">${esc([...project.name.trim()][0]?.toUpperCase() ?? '')}</i>`
}
const tool = (action, label, symbol) => `<button data-do="${action}" title="${label}" aria-label="${label}">${icon(symbol)}</button>`
const age = at => {
  const mins = Math.max(0, Math.floor((Date.now() - at) / 60000))
  return mins >= 2880 ? Math.floor(mins / 1440) + 'd' : mins >= 60 ? Math.floor(mins / 60) + 'h' : mins ? mins + 'm' : 'now'
}
const time = at => new Date(at).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})
let questions = []
const find = id => questions.find(q => q.id === id)
const group = q => ['open','snoozed'].includes(q.state) ? q.state : 'recent'
const views = { open: 'Open', snoozed: 'Snoozed', recent: 'Recent' }
const narrow = matchMedia('(max-width: 759px)')
function setTheme() {
  const root = document.documentElement
  root.dataset.theme = root.classList.contains('dark') ? 'dark' : 'light'
  const toggle = $('[data-do="theme"]')
  if (toggle) toggle.innerHTML = icon(root.dataset.theme === 'dark' ? 'sun' : 'moon')
}
setTheme()
orca.on('theme', setTheme)
const drafts = new Map()
const clarification = 'What do you need from me? Please send the question and your recommended next step.'
const terminalLines = q => q.evidence?.[0]?.code?.trim().split('\n') || []
const agentNames = new Map([
  ['codex','Codex'], ['claude','Claude'], ['antigravity','Antigravity'], ['opencode','OpenCode']
])
const agentName = (q, fallback = 'Unknown agent') => {
  const kind = q.agent.kind.trim()
  if (!kind || kind === 'unknown') return fallback
  return esc(agentNames.get(kind.toLowerCase()) || kind[0].toUpperCase() + kind.slice(1))
}
const letters = pick => pick ? pick.split(',') : []
function draft(q) {
  const d = drafts.get(q.id) || {picks: {}, notes: {}, note: '', reply: q.source === 'terminal' ? clarification : ''}
  drafts.set(q.id, d)
  for (const {n, alternatives} of q.proposals) {
    const known = letters(d.picks[n]).every(id => alternatives.some(a => a.id === id))
    // Without a recommendation nothing is picked, because Go would then accept what nobody advised.
    if (d.picks[n] === undefined || !known) d.picks[n] = q.recommended ? 'a' : ''
  }
  return d
}
const saving = new Map()
/** Keeps a draft at once, because Orca can close this screen at any time. One write runs for each draft. */
async function keepDraft(id) {
  if (saving.has(id)) return saving.set(id, true)
  do {
    saving.set(id, false)
    await orca.storage.set('draft:' + id, drafts.get(id)).catch(() => {})
  } while (saving.get(id))
  saving.delete(id)
}
function groups(view) {
  const sorted = questions.filter(q => group(q) === view).sort((a, b) => {
    if (view === 'recent') return (b.answer?.at || b.askedAt) - (a.answer?.at || a.askedAt)
    if (view === 'snoozed') return a.snoozedUntil - b.snoozedUntil
    return Number(b.blocking) - Number(a.blocking) || b.askedAt - a.askedAt
  })
  const result = new Map()
  for (const q of sorted) {
    if (!result.has(q.project.id)) result.set(q.project.id, [])
    result.get(q.project.id).push(q)
  }
  return [...result.values()]
}
let view = 'open'
let current
let panel = surface === 'page' && !narrow.matches ? 'editor' : 'list'
let active = 1
let menu = ''
let composing = false
let shortcuts = true
let showNote = false
const busy = new Set()
const isHeld = q => (q.answer?.heldUntil ?? 0) > Date.now()
const collapsed = new Set()
const list = () => groups(view).flat()
const stateText = q => ({
  open: q.reopens ? 'Answer reopens agent' : q.blocking ? 'Waiting' : 'Working',
  snoozed: 'Until ' + time(q.snoozedUntil),
  withdrawn: 'Withdrawn', gone: 'Agent gone', closed: 'Closed',
  answered: {waiting: 'On its way', yes: 'Delivered', failed: 'Delivery failed'}[q.answer?.delivered]
})[q.state]
function statusLine(q) {
  const symbol = {open: q.reopens ? 'reopen' : q.blocking ? 'pause' : 'play', snoozed: 'clock', gone: 'close',
    withdrawn: 'undo', closed: 'check', answered: {yes: 'check', failed: 'alert', waiting: 'clock'}[q.answer?.delivered]}[q.state]
  return `<span class="state ${symbol}">${icon(symbol)}${stateText(q)}</span>`
}
function row(q) {
  const simple = q.state === 'open' && q.proposals.length === 1 &&
    q.proposals[0].alternatives.map(a => a.text).join('/') === 'Yes/No'
  const count = q.proposals.length
  const line = q.source === 'terminal' && terminalLines(q).at(-1)
  return `<div class="row ${current === q && panel === 'editor' ? 'selected' : ''}">
    <button class="question" data-do="open" data-id="${esc(q.id)}" ${current === q ? 'aria-current="true"' : ''}>
      ${line ? `<span class="rowTitle fromTerminal">${icon('terminal')}<span class="sr">Last terminal line: </span>${esc(line.trim())}</span>` :
        `<span class="rowTitle">${inline(q.title)}</span>`}
      <span class="meta"><span>${esc(q.workspace.name)}</span>${statusLine(q)}<span>${agentName(q)}</span>
      ${count > 1 ? `<span>${count} picks</span>` : ''}<time>${age(q.answer?.at || q.askedAt)}</time></span>
      ${simple && q.recommended ? `<span class="yesResult"><b>Yes</b> ${icon('right')}${inline(q.recommended)}</span>` : ''}
    </button>
    ${simple ? `<div class="quick">${q.proposals[0].alternatives.map(a =>
      `<button data-do="quick" data-id="${esc(q.id)}" value="${esc(a.id)}" title="${esc(a.result)}" aria-label="${esc(`${a.text}. ${q.title} ${a.result}`)}">${esc(a.text)}</button>`).join('')}</div>` : ''}
  </div>`
}
function empty() {
  return `<div class="empty">${icon(view === 'snoozed' ? 'clock' : 'inbox')}
    <h2>${{open:'Nothing waits', snoozed:'Nothing snoozed', recent:'No recent answers'}[view]}</h2>
    <p>${view === 'open' ? 'New questions will appear here.' : 'Check the open queue for questions.'}</p>
    <button class="secondary" data-do="view" value="${view === 'open' ? 'recent' : 'open'}">${view === 'open' ? 'View recent answers' : 'Open queue'}</button></div>`
}
function sidebar() {
  const count = key => questions.filter(q => group(q) === key).length
  const failed = questions.filter(q => q.answer?.delivered === 'failed')
  const host = $('#queue')
  const scroll = $('.tree')?.scrollTop || 0
  host.innerHTML = `<header><strong>${icon('inbox')} Needs You</strong><span class="grow"></span>
    ${tool('help','Keyboard shortcuts (?)','keys')}${orca.switchTheme ? tool('theme','Switch theme',document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon') : ''}
    ${tool('hide','Close queue','close')}</header>
    <div class="tabs">${Object.entries(views).map(([key,label]) =>
      `<button data-do="view" value="${key}" aria-pressed="${key === view}">${label} <span>${count(key)}</span></button>`).join('')}</div>
    <div class="tree">${groups(view).map(items => {
      const q = items[0], id = q.project.id
      return `<section><button class="project" data-do="collapse" value="${esc(id)}" aria-expanded="${!collapsed.has(id)}">
        ${icon(collapsed.has(id) ? 'right' : 'down')}${projectMark(q)}<b>${esc(q.project.name)}</b><span>${items.length}</span>
        </button>${collapsed.has(id) ? '' : items.map(row).join('')}</section>`
    }).join('') || empty()}</div>
    ${failed.length ? `<button class="failure" data-do="open" data-id="${esc(failed[0].id)}">${icon('alert')}${failed.length} failed ${failed.length === 1 ? 'delivery' : 'deliveries'}<span class="grow"></span>Review ${icon('right')}</button>` : ''}
    <div class="status">${icon('inbox')} ${count('open')} open <span class="grow"></span>${questions.filter(q => q.state === 'open' && q.blocking).length} waiting</div>`
  $('.tree').scrollTop = scroll
}
const pictures = new Map()
/** A screen reads no files, so the worker sends each picture. */
async function showPictures(q) {
  for (const button of document.querySelectorAll('main .map')) {
    const path = button.value, key = q.id + path
    if (!pictures.has(key)) pictures.set(key, orca.plugin.request('evidence.image', {id: q.id, path}))
    try {
      button.querySelector('img').src = (await pictures.get(key)).dataUrl
    } catch (error) {
      pictures.delete(key)
      button.disabled = true
      button.querySelector('img').replaceWith(error.message)
    }
  }
}
function evidence(e) {
  if (e.image) return `<button class="map" data-do="image" value="${esc(e.image)}"><img alt="${esc(e.label)}"><span>${esc(e.label)}${icon('expand')}</span></button>`
  if (/^https?:\/\//.test(e.url ?? '')) return `<p class="source"><a href="${esc(e.url)}" data-url>${icon('link')}${esc(e.label)}</a></p>`
  return `<details class="source"><summary>${icon('file')}<span>${esc(e.path ? e.path + (e.line ? ':' + e.line : '') : e.label)}</span>${icon('down')}</summary>
    ${e.path ? `<p>${esc(e.label)}</p>` : ''}${e.code ? `<pre><code>${esc(e.code)}</code></pre>` : ''}
    ${e.path ? `<button class="secondary" data-do="file" value="${esc(e.path)}">Open file</button>` : ''}</details>`
}
function context(q) {
  return `<aside id="context" tabindex="-1">
    <h2>Context</h2>
    ${q.now ? markdown(q.now) : ''}
    ${q.found ? `<h3>What ${agentName(q, 'the agent')} found</h3>${markdown(q.found)}` : ''}
    ${(q.evidence || []).slice(q.source === 'terminal' ? 1 : 0).map(evidence).join('')}
    ${q.waiting ? `<h3>What’s waiting</h3>${markdown(q.waiting)}` : ''}
    <h3>Task</h3>${markdown(q.task)}
    <p class="workspaceName">${esc(q.workspace.name)}</p>
    <div class="branch">${icon('branch')}${esc(q.workspace.branch || q.workspace.name)}</div>
    ${[['Already decided',q.decisions],['Done when',q.doneWhen]].map(([label,items]) => items?.length ?
      `<details><summary>${label} (${items.length})${icon('down')}</summary><ul>${items.map(item => `<li>${inline(item, true)}</li>`).join('')}</ul></details>` : '').join('')}
  </aside>`
}
function field(label, key, text, placeholder) {
  return `<label>${label}<textarea data-field="${key}" rows="2" placeholder="${placeholder}">${esc(text || '')}</textarea></label>`
}
function proposal(q,p) {
  const d = q.answer || draft(q)
  const editable = q.state === 'open'
  const simple = q.proposals.length === 1
  const binary = simple && (p.alternatives[0].text === 'Yes' || p.text === q.title)
  const closed = ['gone','withdrawn','closed'].includes(q.state)
  const heading = closed || q.answer?.action === 'reply' ? 'Original choices' : q.state === 'snoozed' ? 'Suggested answer' : 'Your answer'
  return `<section class="proposal" data-n="${p.n}">
    <div class="proposalTitle"><h2 id="p${p.n}">${simple ? '' : `<span>${p.n}.</span> `}${binary ? heading : inline(p.text)}${p.multiple && editable ? ' <small>Pick one or more</small>' : ''}</h2>
    ${editable && !composing ? `<button data-do="note" value="${p.n}">${icon('note')}Note</button>` : ''}</div>
    <div class="choices" role="group" aria-labelledby="p${p.n}">${p.alternatives.map(a => {
      const picked = !closed && letters(d.picks[p.n]).includes(a.id)
      return `<button class="option" data-do="pick" value="${esc(a.id)}" aria-pressed="${picked}" ${editable && !composing ? '' : 'disabled'}>
        <span class="letter">${esc(a.id.toUpperCase())}</span>
        <span><span class="name">${inline(a.text)} ${a.id === 'a' && q.recommended ? '<small>Recommended</small>' : ''}</span>
        <span class="result">${inline(a.result)}${a.cost ? ' ' + inline(a.cost) : ''}</span></span>
        ${icon('check')}</button>`
    }).join('')}</div>
    ${p.why || p.evidence?.length ? `<details><summary>${icon('right')}Why this choice?</summary>${markdown(p.why || '')}${(p.evidence || []).map(evidence).join('')}</details>` : ''}
    ${editable ? `<div class="note" ${d.notes[p.n] ? '' : 'hidden'}>${field('Note on proposal ' + p.n,p.n,d.notes[p.n],'Add a detail for the agent')}</div>` :
      d.notes[p.n] ? `<p>Note · ${esc(d.notes[p.n])}</p>` : ''}
    </section>`
}
const missing = q => q.proposals.some(p => !draft(q).picks[p.n])
function summary(q) {
  const d = draft(q), n = q.proposals.length
  if (missing(q)) return n === 1 ? 'Pick a choice' : 'Pick a choice for each question'
  const changes = Object.values(d.picks).filter(pick => pick !== 'a').length
  if (!q.recommended) return n === 1 ? 'Send choice ' + d.picks[1].toUpperCase() : 'Send ' + n + ' choices'
  if (changes) return n === 1 ? 'Send choice ' + d.picks[1].toUpperCase() : changes + (changes === 1 ? ' change' : ' changes') + ' across ' + n + ' proposals'
  return n === 1 ? 'Accept recommendation' : 'Accept all ' + n + ' recommendations'
}
function footer(q) {
  const primary = (action, label) => `<button class="primary" data-do="${action}">${icon('check')}${label}</button>`
  if (q.state === 'snoozed') return primary('wake','Return to open')
  const remove = `<button data-do="dismiss" title="Remove this question" class="general">${icon('trash')}Remove</button>`
  const openTerminal = `<button data-do="terminal">${icon('terminal')}Open terminal</button>`
  if (q.answer?.delivered === 'failed') return `<button data-do="dismiss">${icon('trash')}Remove</button>
    <span class="grow"></span>${openTerminal}${primary('retry','Retry delivery')}`
  if (isHeld(q)) return `<button class="secondary" data-do="undo" data-id="${esc(q.id)}">${icon('undo')}Undo answer</button>`
  if (q.state !== 'open') return '<button class="secondary" data-do="view" value="open">Back to open</button>'
  const snooze = `<button data-do="later">${icon('clock')}Snooze</button>`
  if (q.source === 'terminal') return `${snooze}<span class="grow"></span>
    ${openTerminal}
    <button class="primary" data-do="send">${icon('reply')}<span></span></button>`
  if (composing) return `<button data-do="cancel">Cancel</button><span class="grow"></span>${primary('send','Send reply')}`
  return `${snooze}${q.reopens ? remove : ''}
    <button data-do="reply">${icon('reply')}Reply</button>
    <button data-do="general" title="Add a note to all choices" class="general">${icon('note')}Add note</button>
      <span class="grow"></span><span class="summary" role="status">${summary(q)}</span>
      ${primary('go', 'Go <kbd>G</kbd>')}`
}
function updateSend() {
  const go = $('[data-do="go"]')
  if (go) go.disabled = missing(current)
  const button = $('[data-do="send"]')
  if (!button) return
  const reply = draft(current).reply.trim()
  button.disabled = !reply
  if (current.source === 'terminal') {
    button.querySelector('span').textContent = reply === clarification ? 'Ask for the question' : 'Send reply'
  }
}
function overview(q) {
  const picks = draft(q).picks
  return q.proposals.map(p => {
    const chosen = p.alternatives.filter(a => letters(picks[p.n]).includes(a.id))
    return `<button data-do="jump" value="${p.n}">
      <b>${p.n}${esc(chosen.map(a => a.id.toUpperCase()).join(''))}</b>
      <span>${picks[p.n] === 'a' && q.recommended || !chosen.length ? inline(p.text) : chosen.map(a => inline(a.text)).join(', ')}</span>${icon('right')}</button>`
  }).join('')
}
function decision(q) {
  const delivered = q.answer?.delivered
  const message = {
    open: q.reopens ? 'The agent is closed. Your answer opens it again with its earlier conversation.' : '',
    gone: 'The agent disconnected. You can review the question, but there is no agent to receive an answer.',
    withdrawn: 'The agent withdrew this question. No answer is needed.',
    closed: 'The agent went on by itself. No answer is needed.',
    snoozed: 'This question returns to Open at ' + time(q.snoozedUntil || Date.now()) + '.',
    answered: { failed: (q.answer?.problem || 'The agent did not receive this answer.') + ' Your answer is saved for a retry.',
      yes:'The agent received your answer at ' + time(q.answer?.at || Date.now()) + '.',
      waiting: isHeld(q) ? 'Your answer is queued. Undo to change it before delivery.' :
        q.reopens ? 'Your answer opens the agent again, then goes to it.' : 'Your answer is on its way to the agent.' }[delivered]
  }[q.state]
  return `<div class="article">
    <h1 tabindex="-1">${inline(q.title)}</h1>
    <div class="byline">${statusLine(q)}<span>${agentName(q)}</span><span>${age(q.askedAt) === 'now' ? 'Just now' : age(q.askedAt) + ' ago'}</span>
      <button data-do="context">Context ${icon('down')}</button></div>
    ${message ? `<p class="message ${delivered || ''}">${esc(message)}</p>` : ''}
    ${q.answer?.note ? `<p class="message"><b>${q.answer.action === 'reply' ? 'Your reply' : 'Your note'}</b><br>${esc(q.answer.note)}</p>` : ''}
    ${q.recommended ? `<div class="recommend"><strong>${icon('check')}Recommended</strong><p>${inline(q.recommended)}</p></div>` : ''}
    ${q.source === 'terminal' ?
      `<section class="terminal"><h2>${icon('terminal')}Terminal</h2>
        <pre tabindex="0" role="region" aria-label="Last terminal lines">${esc(terminalLines(q).join('\n') || 'The terminal shows no text.')}</pre>
        ${q.state === 'open' ? field('Reply to ' + agentName(q, 'the agent'),'reply',draft(q).reply,'Write your reply') : ''}
      </section>` : ''}
    ${q.proposals.length > 1 && q.state === 'open' ?
      `<details class="overview"><summary>${icon('down')}Review all ${q.proposals.length} picks</summary><div>${overview(q)}</div></details>` : ''}
    ${q.proposals.map(p => proposal(q,p)).join('')}
    </div>${context(q)}`
}
const position = () => {
  const items = list(), at = items.indexOf(current)
  return at < 0 ? items.length + ' ' + views[view].toLowerCase() : at + 1 + ' of ' + items.length
}
function render(reset = false) {
  document.body.dataset.panel = panel
  const q = current, items = list()
  const scroll = $('.scroll')?.scrollTop || 0
  const openDetails = reset ? [] : [...document.querySelectorAll('main details')].map(el => el.open)
  sidebar()
  $('main').innerHTML = `<header>
    ${tool('list','Show queue','inbox')}
    ${q ? `<strong>${projectMark(q)}${esc(q.project.name)}</strong><span class="crumb">/</span><span class="workspace">${esc(q.workspace.name)}</span>` : 'Needs You'}
    <span class="grow"></span>
    ${items.length ? `<span class="position">${position()}</span>
      ${tool('prev','Previous question (K)','left')}${tool('next','Next question (J)','right')}` : ''}
    </header>
    <div class="scroll" tabindex="0" role="region" aria-label="Decision">
    ${q ? `<div class="sheet">${decision(q)}</div>` : empty()}</div>
    ${q ? `<div class="compose" ${composing || showNote ? '' : 'hidden'}>
      ${composing ? field('Reply instead of sending choices','reply',draft(q).reply,'Write your reply') :
      field('Note for the agent','note',draft(q).note,'Optional instructions for all choices')}</div>
      <footer>${footer(q)}</footer>` : ''}`
  document.querySelectorAll('main details').forEach((el,i) => el.open = !!openDetails[i])
  $('.scroll').scrollTop = reset ? 0 : scroll
  updateSend()
  if (q) void showPictures(q)
  if (!shortcuts) document.querySelectorAll('kbd').forEach(el => el.hidden = true)
  if (reset && panel === 'editor') {
    const heading = $('h1') || $('main .empty button')
    heading.focus({preventScroll:true})
    $('.selected')?.scrollIntoView({block:'nearest'})
  }
}

function select(q, where = 'editor') {
  current = q
  if (q) {
    view = group(q)
    collapsed.delete(q.project.id)
  }
  active = 1
  composing = false
  showNote = !!q && q.state === 'open' && !!draft(q).note
  panel = where
  if (surface === 'page') orca.document.setViewState({opened, id: q?.id ?? null})
  render(true)
  if (where === 'list') ($('.question[aria-current]') || $('.tabs [aria-pressed="true"]')).focus()
}
function move(by) {
  const items = list()
  if (items.length) select(items[(items.indexOf(current) + by + items.length) % items.length], panel)
}
/** The question after this one, by id: the objects are new after each refresh. */
function after(q) {
  const items = list()
  return (items[items.indexOf(q) + 1] || items.find(item => item !== q))?.id
}
let notice = ''
let shown = ''
function receipts() {
  const held = questions.filter(isHeld)
  const key = notice + held.map(q => q.id).join()
  if (key === shown) return
  shown = key
  keepingFocus(() => {
    $('#receipts').innerHTML = (notice && `<div class="receipt"><span>${esc(notice)}</span>${tool('unsay','Close message','close')}</div>`) + held.map(q =>
      `<div class="receipt"><span>${esc(q.project.name)} · ${esc(q.workspace.name)}<b>Sending in <time data-id="${esc(q.id)}">${HOLD_MS / 1000}</time>s</b></span>
      <button data-do="undo" data-id="${esc(q.id)}" aria-label="Undo answer for ${esc(q.workspace.name)}">${icon('undo')}Undo</button></div>`).join('')
  })
}
function say(message) {
  notice = message
  receipts()
}
/** The same control after its markup was drawn again. Focus stays away when the person types in another part of Orca. */
function keepingFocus(draw) {
  const el = document.activeElement
  const box = document.hasFocus() && el?.closest('nav,main,#receipts')
  const {selectionStart, selectionEnd} = el ?? {}
  const again = box ? sameControl(el, box) : undefined
  draw()
  const now = again?.()
  if (!now || now === document.activeElement) return
  now.focus({preventScroll: true})
  if (selectionStart != null) now.setSelectionRange(selectionStart, selectionEnd)
}
function sameControl(el, box) {
  const n = el.closest('.proposal')?.dataset.n
  const names = ['data-do','data-id','data-field','value','class'].filter(name => el.hasAttribute(name) && (name !== 'class' || !el.dataset.do))
  const selector = (box.id ? '#' + box.id : box.localName) + (n ? ` .proposal[data-n="${n}"]` : '') + ' ' + el.localName +
    names.map(name => `[${name}="${CSS.escape(el.getAttribute(name))}"]`).join('')
  return () => $(selector)
}
/** Reads the questions again and draws what changed. */
let reading = Promise.resolve()
const refresh = () => (reading = reading.catch(() => {}).then(async () => {
  const {asks} = await orca.plugin.request('asks.list')
  const before = new Map(questions.map(q => [q.id, q]))
  questions = asks
  for (const q of asks) {
    const old = before.get(q.id)?.answer
    if (old?.delivered === 'waiting' && q.answer && q.answer.delivered !== 'waiting') {
      $('#announce').textContent = q.workspace.name + (q.answer.delivered === 'yes' ? ' answer delivered.' : ' answer not delivered.')
    }
  }
  const last = current
  // A question that is off the list stays in view, so that a key press cannot answer another one by mistake.
  if (last) current = find(last.id) || {...last, state: 'closed'}
  else if (panel === 'editor' && view === 'open') current = list()[0]
  if (last?.state === 'snoozed' && current.state === 'open') view = 'open'
  keepingFocus(() => {
    if (JSON.stringify(last) !== JSON.stringify(current)) return render()
    sidebar()
    if ($('.position')) $('.position').textContent = position()
  })
  receipts()
}))
/** Asks the worker to do something. False, with a message on the screen, when it did not happen. */
async function act(name, input) {
  try {
    await orca.plugin.request(name, input)
    notice = ''
    await refresh()
    return true
  } catch (error) {
    say(error.message)
    return false
  }
}
async function send(q, action) {
  const d = draft(q)
  const reply = action === 'reply'
  if (q.state !== 'open' || busy.has(q.id) || (reply ? !d.reply.trim() : missing(q))) return
  const revised = Object.values(d.picks).some(pick => pick !== 'a') || d.note.trim() || Object.values(d.notes).some(s => s.trim())
  const next = after(q)
  busy.add(q.id)
  const sent = await act('asks.answer', {
    id: q.id, holdMs: HOLD_MS, action: reply ? 'reply' : revised ? 'revise' : 'go',
    ...(reply ? {note: d.reply} : {picks: d.picks, notes: d.notes, note: d.note})
  })
  busy.delete(q.id)
  if (sent && current?.id === q.id) select(find(next), panel)
}
let minute = Date.now()
setInterval(() => {
  for (const el of document.querySelectorAll('#receipts time')) {
    el.textContent = Math.max(1, Math.ceil(((find(el.dataset.id)?.answer?.heldUntil ?? 0) - Date.now()) / 1000))
  }
  receipts()
  if (Date.now() - minute < 60000) return
  minute = Date.now()
  keepingFocus(sidebar)
}, 500)

let returnFocus
function closePopup() {
  $('#popup')?.remove()
  menu = ''
  returnFocus?.()?.focus()
}
function popup(type, html) {
  menu = type
  const el = document.activeElement
  const from = el?.closest('nav,main')
  returnFocus = from ? sameControl(el, from) : undefined
  const box = document.createElement('dialog')
  box.id = 'popup'
  box.className = type
  box.setAttribute('aria-label', {later:'Snooze until', help:'Keyboard shortcuts', image:'Picture'}[type])
  box.innerHTML = html
  box.oncancel = closePopup
  box.onclick = e => {
    if (e.target !== box) return
    const r = box.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closePopup()
  }
  document.body.append(box)
  box.showModal()
  if (type === 'later') {
    const anchor = $('[data-do="later"]').getBoundingClientRect()
    box.style.left = Math.min(anchor.left, innerWidth - box.offsetWidth - 12) + 'px'
    box.style.bottom = Math.min(innerHeight - anchor.top + 6, innerHeight - box.offsetHeight) + 'px'
  }
}
function help() {
  popup('help', `<header><strong>Keyboard shortcuts</strong>${tool('close','Close','close')}</header>
    ${Object.entries({'J / K':'Next / previous question', '↓ / ↑':'Next / previous proposal','A – F':'Pick a choice',
      G:'Send choices', R:'Reply', S:'Snooze', U:'Undo latest answer', '⌘ / Ctrl + Enter':'Send reply or choices',
      Esc:'Close or go back', '?':'Keyboard shortcuts'}).map(([k,v]) => `<p>${v}<kbd>${k}</kbd></p>`).join('')}
    <label><input type="checkbox" ${shortcuts ? 'checked' : ''}> Enable single-key shortcuts</label>`)
}
function pick(button) {
  const section = button.closest('.proposal')
  active = Number(section.dataset.n)
  const {picks} = draft(current)
  const {multiple} = current.proposals.find(p => p.n === active)
  const chosen = new Set(multiple ? letters(picks[active]) : [])
  if (!chosen.delete(button.value)) chosen.add(button.value)
  picks[active] = [...chosen].sort().join()
  void keepDraft(current.id)
  for (const el of section.querySelectorAll('.option')) el.setAttribute('aria-pressed', String(chosen.has(el.value)))
  updateSend()
  $('.summary').textContent = summary(current)
  if ($('.overview')) $('.overview div').innerHTML = overview(current)
  button.focus({preventScroll:true})
}
document.addEventListener('input', e => {
  const key = e.target.dataset.field
  if (!key) return
  const d = draft(current)
  if (key === 'reply' || key === 'note') d[key] = e.target.value
  else d.notes[key] = e.target.value
  void keepDraft(current.id)
  if (key === 'reply') updateSend()
})
document.addEventListener('change', e => {
  if (e.target.type === 'checkbox') {
    shortcuts = e.target.checked
    void orca.storage.set('shortcuts', shortcuts)
    document.querySelectorAll('main kbd').forEach(el => el.hidden = !shortcuts)
  }
})
document.addEventListener('focusin', e => {
  const section = e.target.closest('.proposal')
  if (section) active = Number(section.dataset.n)
})
document.addEventListener('click', async e => {
  const link = e.target.closest('a[data-url]')
  if (link) {
    e.preventDefault()
    return orca.shell.openExternal(link.href)
  }
  const button = e.target.closest('button')
  if (!button) return
  const {do: action, id} = button.dataset
  const value = button.value, q = current
  switch (action) {
    case 'theme': orca.switchTheme(); break
    case 'unsay': say(''); break
    case 'view':
      view = value
      select(list()[0], panel)
      if (panel === 'list') $('.tabs [aria-pressed="true"]').focus()
      break
    case 'open': {
      const target = find(id)
      if (surface === 'page') select(target)
      // The page has room for the whole question. When Orca cannot open it, the question opens here.
      else if (await act('page.open', {id})) {
        current = find(id)
        keepingFocus(sidebar)
      } else select(target)
      break
    }
    case 'list': {
      panel = 'list'
      render()
      const target = $('.question[aria-current]') || $('.tabs [aria-pressed="true"]')
      target.focus()
      break
    }
    case 'hide': panel = 'editor'; render(); $('h1')?.focus(); break
    case 'next': move(1); break
    case 'prev': move(-1); break
    case 'collapse':
      if (collapsed.has(value)) collapsed.delete(value)
      else collapsed.add(value)
      sidebar()
      $('.project[value="' + CSS.escape(value) + '"]').focus()
      break
    case 'context': $('#context').focus(); $('#context').scrollIntoView(); break
    case 'quick': {
      const target = find(id)
      draft(target).picks[1] = value
      await send(target, 'pick')
      break
    }
    case 'jump': {
      $('.overview').open = false
      const section = $('.proposal[data-n="' + value + '"]')
      active = Number(value)
      section.querySelector('[aria-pressed="true"]').focus({preventScroll:true})
      section.scrollIntoView({block:'start'})
      break
    }
    case 'pick': pick(button); break
    case 'note': {
      const note = button.closest('.proposal').querySelector('.note')
      note.hidden = !note.hidden && !note.querySelector('textarea').value
      if (!note.hidden) note.querySelector('textarea').focus()
      break
    }
    case 'general': case 'reply': case 'cancel':
      if (action === 'general') showNote = !!draft(q).note || !showNote
      else composing = action === 'reply'
      render()
      if (composing || showNote) $('.compose textarea').focus()
      else $('[data-do="reply"]').focus()
      break
    case 'go': case 'send': await send(q, action === 'send' ? 'reply' : action); break
    case 'retry': await act('asks.retry', {id: q.id}); break
    case 'dismiss': {
      const next = after(q)
      if (await act('asks.dismiss', {id: q.id})) select(find(next), panel)
      break
    }
    case 'undo': {
      const wasReply = find(id)?.answer?.action === 'reply'
      if (!(await act('asks.undo', {id}))) break
      const target = find(id)
      select(target, surface === 'page' ? 'editor' : panel)
      if (wasReply && panel === 'editor') {
        if (target.source === 'terminal') $('[data-field="reply"]').focus()
        else $('[data-do="reply"]').click()
      }
      break
    }
    case 'later':
      popup('later', `<header><strong>Snooze for</strong>${tool('close','Close','close')}</header>
        ${[15,60,240].map(minutes => `<button data-do="snooze" value="${minutes}">${minutes === 15 ? '15 minutes' : minutes === 60 ? '1 hour' : '4 hours'}<span>${time(Date.now() + minutes*60000)}</span></button>`).join('')}`)
      break
    case 'snooze': {
      closePopup()
      const next = after(q)
      const until = Date.now() + Number(value) * 60000
      if (!(await act('asks.snooze', {id: q.id, until}))) break
      select(find(next), panel)
      $('#announce').textContent = 'Snoozed until ' + time(until)
      break
    }
    case 'wake':
      if (await act('asks.snooze', {id: q.id, until: null})) select(find(q.id))
      break
    case 'image':
      popup('image', `<header><strong>${esc(button.querySelector('img').alt)}</strong>${tool('close','Close','close')}</header>${button.querySelector('img').outerHTML}`)
      break
    case 'file': await act('evidence.open', {id: q.id, path: value}); break
    case 'terminal': await act('terminal.show', {id: q.id}); break
    case 'help': help(); break
    case 'close': closePopup(); break
  }
})
document.addEventListener('keydown', e => {
  if (menu || e.isComposing || e.altKey || e.repeat) return
  const k = e.key.toLowerCase(), editing = e.target.matches('textarea,input')
  const press = action => $('main [data-do="' + action + '"]')?.click()
  if (e.ctrlKey || e.metaKey) {
    if (k === 'enter' && panel === 'editor') {
      e.preventDefault()
      press(composing || current?.source === 'terminal' ? 'send' : 'go')
    }
    return
  }
  if (k === 'escape') {
    if (composing) press('cancel')
    else if (editing) e.target.blur()
    else if (panel === 'editor' && matchMedia('(max-width:1159px)').matches) press('list')
    return
  }
  if (editing || !shortcuts) return
  if (k === '?') return help()
  if (k === 'u') {
    e.preventDefault()
    return [...document.querySelectorAll('.receipt button')].at(-1)?.click()
  }
  if (k === 'j' || k === 'k') return move(k === 'j' ? 1 : -1)
  if (!current || current.state !== 'open' || panel !== 'editor' || composing) return
  if (e.target.closest('nav') && !e.target.closest('.selected')) return
  if (k === 'arrowdown' || k === 'arrowup' || /^[a-f]$/.test(k)) {
    const sections = [...document.querySelectorAll('.proposal')]
    if (!sections.length) return
    e.preventDefault()
    const change = k === 'arrowdown' ? 1 : k === 'arrowup' ? -1 : 0
    active = Math.min(sections.length, Math.max(1, active + change))
    const section = sections[active - 1]
    if (change) section.querySelector('[aria-pressed="true"]').focus({preventScroll:true})
    else section.querySelector('[value="' + k + '"]')?.click()
    section.scrollIntoView({block:'nearest'})
  }
  if (k === 'g') press('go')
  if (k === 'r') {
    e.preventDefault()
    if (current.source === 'terminal') $('[data-field="reply"]').select()
    else press('reply')
  }
  if (k === 's') press('later')
})
narrow.onchange = () => {
  panel = narrow.matches || surface === 'panel' ? 'list' : 'editor'
  render()
}

/** The page shows the question that its file names, or the one that was in view when Orca closed the tab. */
let opened = 0
function follow({content}) {
  let file
  try {
    file = JSON.parse(content.text)
  } catch {
    file = {}
  }
  if (current && file.at === opened) return
  const last = orca.document.getViewState()
  opened = file.at ?? 0
  const q = find(last?.opened === opened ? last.id : file.ask) || find(file.ask) || list()[0]
  select(q)
}
async function start() {
  try {
    shortcuts = (await orca.storage.get('shortcuts')) !== false
    await Promise.all((await orca.storage.keys()).filter(key => key.startsWith('draft:')).map(async key =>
      drafts.set(key.slice(6), await orca.storage.get(key))))
    await refresh()
  } catch (error) {
    document.body.dataset.panel = 'editor'
    $('main').innerHTML = `<div class="empty">${icon('alert')}<h1>The questions did not load</h1><p>${esc(error.message)}</p>
      <button class="secondary">Try again</button></div>`
    $('main button').onclick = start
    return
  }
  render()
  orca.plugin.on('asks.changed', () => refresh().catch(error => say(error.message)))
  if (surface === 'page') orca.document.onDidChange(follow)
}
start()
