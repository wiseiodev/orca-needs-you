const $ = selector => document.querySelector(selector)
const esc = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')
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
  expand: 'M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6',
  0: 'M4 19 17 6m-6 0h6v6M4 6l4 4m5 5 4 4',
  1: 'M3 5q5-2 9 1 4-3 9-1v14q-5-2-9 1-4-3-9-1ZM12 6v14',
  2: 'M2 9q3-4 7 0t7 0q3-4 6 0M2 15q3-4 7 0t7 0q3-4 6 0',
  3: 'M13 2q2 5-2 10-3-1-3-5-9 12 4 15 13-3 4-16 0 5-3 6'
}
const icon = key => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${paths[key]}"/></svg>`
const projectMark = q => `<i class="mark p${q.project.id}">${icon(q.project.id)}</i>`
const tool = (action, label, symbol) => `<button data-do="${action}" title="${label}" aria-label="${label}">${icon(symbol)}</button>`
const age = at => {
  const mins = Math.max(0, Math.floor((Date.now() - at) / 60000))
  return mins >= 60 ? Math.floor(mins / 60) + 'h' : mins ? mins + 'm' : 'now'
}
const time = at => new Date(at).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})
const find = id => questions.find(q => q.id === id)
const group = q => ['open','snoozed'].includes(q.state) ? q.state : 'recent'
const views = { open: 'Open', snoozed: 'Snoozed', recent: 'Recent' }
const params = new URLSearchParams(location.search)
const narrow = matchMedia('(max-width: 759px)')
const dark = matchMedia('(prefers-color-scheme: dark)')
let theme = params.get('theme')
function setTheme() {
  const root = document.documentElement
  const hostMode = ['light','dark'].find(mode => root.classList.contains(mode))
  root.dataset.theme = theme || hostMode || (dark.matches ? 'dark' : 'light')
  const toggle = $('[data-do="theme"]')
  if (toggle) toggle.innerHTML = icon(root.dataset.theme === 'dark' ? 'sun' : 'moon')
}
setTheme()
dark.onchange = setTheme
window.orca?.on('theme', setTheme)
const drafts = new Map()
const clarification = 'What do you need from me? Please send the question and your recommended next step.'
const terminalLines = q => q.evidence?.[0]?.code?.trim().split('\n') || []
const agentNames = new Map([
  ['codex','Codex'], ['claude','Claude'], ['antigravity','Antigravity'], ['opencode','OpenCode']
])
const agentName = (q, fallback = 'Unknown agent') => agentNames.get(q.agent.kind.toLowerCase()) || fallback
function draft(q) {
  if (!drafts.has(q.id)) drafts.set(q.id, {
    picks: Object.fromEntries(q.proposals.map(p => [p.n, 'a'])), notes: {}, note: '',
    reply: q.source === 'terminal' ? clarification : ''
  })
  return drafts.get(q.id)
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
const initial = find(params.get('ask'))
let view = initial ? group(initial) : 'open'
let current = initial || groups(view)[0]?.[0]
let panel = initial || !narrow.matches ? 'editor' : 'list'
let active = 1
let menu = ''
let composing = false
let shortcuts = true
let showNote = false
const pending = new Map()
const collapsed = new Set()
const list = () => groups(view).flat()
const stateText = q => ({
  open: q.blocking ? 'Waiting' : 'Working',
  snoozed: 'Until ' + time(q.snoozedUntil),
  withdrawn: 'Withdrawn', gone: 'Agent gone',
  answered: {waiting: 'On its way', yes: 'Delivered', failed: 'Delivery failed'}[q.answer?.delivered]
})[q.state]
function statusLine(q) {
  const symbol = {open: q.blocking ? 'pause' : 'play', snoozed: 'clock', gone: 'close',
    withdrawn: 'undo', answered: {yes: 'check', failed: 'alert', waiting: 'clock'}[q.answer?.delivered]}[q.state]
  return `<span class="state ${symbol}">${icon(symbol)}${stateText(q)}</span>`
}
function row(q) {
  const simple = q.state === 'open' && q.proposals.length === 1 &&
    q.proposals[0].alternatives.map(a => a.text).join('/') === 'Yes/No'
  const count = q.proposals.length
  const title = q.source === 'terminal' ? terminalLines(q).at(-1) || q.title : q.title
  return `<div class="row ${current === q && panel === 'editor' ? 'selected' : ''}">
    <button class="question" data-do="open" data-id="${q.id}" ${current === q ? 'aria-current="true"' : ''}>
      <span class="rowTitle">${esc(title)}</span>
      <span class="meta"><span>${esc(q.workspace.name)}</span>${statusLine(q)}<span>${agentName(q)}</span>
      ${count > 1 ? `<span>${count} picks</span>` : ''}<time>${age(q.answer?.at || q.askedAt)}</time></span>
      ${simple ? `<span class="yesResult"><b>Yes</b> ${icon('right')}${esc(q.recommended)}</span>` : ''}
    </button>
    ${simple ? `<div class="quick">${q.proposals[0].alternatives.map(a =>
      `<button data-do="quick" data-id="${q.id}" value="${a.id}" title="${esc(a.result)}" aria-label="${a.text}. ${esc(q.title)} ${esc(a.result)}">${a.text}</button>`).join('')}</div>` : ''}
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
    ${tool('help','Keyboard shortcuts (?)','keys')}${tool('theme','Switch theme',document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon')}
    ${tool('hide','Close queue','close')}</header>
    <div class="tabs">${Object.entries(views).map(([key,label]) =>
      `<button data-do="view" value="${key}" aria-pressed="${key === view}">${label} <span>${count(key)}</span></button>`).join('')}</div>
    <div class="tree">${groups(view).map(items => {
      const q = items[0], id = q.project.id
      return `<section><button class="project" data-do="collapse" value="${id}" aria-expanded="${!collapsed.has(id)}">
        ${icon(collapsed.has(id) ? 'right' : 'down')}${projectMark(q)}${esc(q.project.name)}<span>${items.length}</span>
        </button>${collapsed.has(id) ? '' : items.map(row).join('')}</section>`
    }).join('') || empty()}</div>
    ${failed.length ? `<button class="failure" data-do="open" data-id="${failed[0].id}">${icon('alert')}${failed.length} failed ${failed.length === 1 ? 'delivery' : 'deliveries'}<span class="grow"></span>Review ${icon('right')}</button>` : ''}
    <div class="status">${icon('inbox')} ${count('open')} open <span class="grow"></span>${questions.filter(q => q.state === 'open' && q.blocking).length} waiting</div>`
  $('.tree').scrollTop = scroll
}
function evidence(e) {
  if (e.image === 'route.svg') return `<button class="map" data-do="image"><img src="./route.svg" alt="Detour from Pier to Hill via Juniper. Harbor is closed."><span>${esc(e.label)}${icon('expand')}</span></button>`
  return `<details class="source"><summary>${icon('file')}${esc(e.path ? e.path + (e.line ? ':' + e.line : '') : e.label)}${icon('down')}</summary>
    ${e.path ? esc(e.label) : ''}${e.code ? `<pre><code>${esc(e.code)}</code></pre>` : ''}</details>`
}
function context(q) {
  return `<aside id="context" tabindex="-1">
    <h2>Context</h2>
    ${q.now ? `<p>${esc(q.now)}</p>` : ''}
    ${q.found ? `<h3>What ${agentName(q, 'the agent')} found</h3><p>${esc(q.found).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')}</p>` : ''}
    ${(q.evidence || []).slice(q.source === 'terminal' ? 1 : 0).map(evidence).join('')}
    ${q.waiting ? `<h3>What’s waiting</h3><p>${esc(q.waiting)}</p>` : ''}
    <h3>Task</h3><p>${esc(q.task)}</p>
    <p class="workspaceName">${esc(q.workspace.name)}</p>
    <div class="branch">${icon('branch')}${esc(q.workspace.branch || q.workspace.name)}</div>
    ${[['Already decided',q.decisions],['Done when',q.doneWhen]].map(([label,items]) => items ?
      `<details><summary>${label} (${items.length})${icon('down')}</summary><ul>${items.map(item => `<li>${esc(item)}</li>`).join('')}</ul></details>` : '').join('')}
  </aside>`
}
function field(label, key, text, placeholder) {
  return `<label>${label}<textarea data-field="${key}" rows="2" placeholder="${placeholder}">${esc(text || '')}</textarea></label>`
}
function proposal(q,p) {
  const d = q.answer || draft(q)
  const editable = q.state === 'open'
  const simple = q.proposals.length === 1
  const binary = simple && p.alternatives[0].text === 'Yes'
  const closed = q.state === 'gone' || q.state === 'withdrawn'
  const heading = closed || q.answer?.action === 'reply' ? 'Original choices' : q.state === 'snoozed' ? 'Suggested answer' : 'Your answer'
  return `<section class="proposal" data-n="${p.n}">
    <div class="proposalTitle"><h2 id="p${p.n}">${simple ? '' : `<span>${p.n}.</span> `}${binary ? heading : esc(p.text)}</h2>
    ${editable && !composing ? `<button data-do="note" value="${p.n}">${icon('note')}Note</button>` : ''}</div>
    <div class="choices" role="group" aria-labelledby="p${p.n}">${p.alternatives.map(a => {
      const picked = !closed && d.picks[p.n] === a.id
      return `<button class="option" data-do="pick" value="${a.id}" aria-pressed="${picked}" ${editable && !composing ? '' : 'disabled'}>
        <span class="letter">${a.id.toUpperCase()}</span>
        <span><span class="name">${esc(a.text)} ${a.id === 'a' ? '<small>Recommended</small>' : ''}</span>
        <span class="result">${esc(a.result)}${a.cost ? ' ' + esc(a.cost) : ''}</span></span>
        ${icon('check')}</button>`
    }).join('')}</div>
    ${p.why || p.evidence ? `<details><summary>${icon('right')}Why this choice?</summary><p>${esc(p.why || '')}</p>${(p.evidence || []).map(evidence).join('')}</details>` : ''}
    ${editable ? `<div class="note" ${d.notes[p.n] ? '' : 'hidden'}>${field('Note on proposal ' + p.n,p.n,d.notes[p.n],'Add a detail for the agent')}</div>` :
      d.notes[p.n] ? `<p>Note · ${esc(d.notes[p.n])}</p>` : ''}
    </section>`
}
function summary(q) {
  const d = draft(q), n = q.proposals.length
  const changes = Object.values(d.picks).filter(id => id !== 'a').length
  if (changes) return n === 1 ? 'Send choice ' + d.picks[1].toUpperCase() : changes + (changes === 1 ? ' change' : ' changes') + ' across ' + n + ' proposals'
  return n === 1 ? 'Accept recommendation' : 'Accept all ' + n + ' recommendations'
}
function footer(q) {
  const primary = (action, label) => `<button class="primary" data-do="${action}">${icon('check')}${label}</button>`
  if (q.state === 'snoozed') return primary('wake','Return to open')
  if (q.answer?.delivered === 'failed') return primary('retry','Retry delivery')
  if (pending.has(q.id)) return `<button class="secondary" data-do="undo" data-id="${q.id}">${icon('undo')}Undo answer</button>`
  if (q.state !== 'open') return '<button class="secondary" data-do="view" value="open">Back to open</button>'
  const snooze = `<button data-do="later">${icon('clock')}Snooze</button>`
  if (q.source === 'terminal') return `${snooze}<span class="grow"></span>
    <button data-do="terminal" aria-expanded="false" aria-controls="output">${icon('terminal')}Open terminal</button>
    <button class="primary" data-do="send">${icon('reply')}<span></span></button>`
  if (composing) return `<button data-do="cancel">Cancel</button><span class="grow"></span>${primary('send','Send reply')}`
  return `${snooze}
    <button data-do="reply">${icon('reply')}Reply</button>
    <button data-do="general" title="Add a note to all choices" class="general">${icon('note')}Add note</button>
      <span class="grow"></span><span class="summary" role="status">${summary(q)}</span>
      ${primary('go', 'Go <kbd>G</kbd>')}`
}
function updateSend() {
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
    const choice = p.alternatives.find(a => a.id === picks[p.n])
    return `<button data-do="jump" value="${p.n}">
      <b>${p.n}${choice.id.toUpperCase()}</b>
      <span>${esc(choice.id === 'a' ? p.text : choice.text)}</span>${icon('right')}</button>`
  }).join('')
}
function decision(q) {
  const delivered = q.answer?.delivered
  const message = {
    gone: 'The agent disconnected. You can review the question, but there is no agent to receive an answer.',
    withdrawn: 'The agent withdrew this question. No answer is needed.',
    snoozed: 'This question returns to Open at ' + time(q.snoozedUntil || Date.now()) + '.',
    answered: { failed:'The agent did not receive this answer. Your choices are saved for retry.',
      yes:'The agent received your answer at ' + time(q.answer?.at || Date.now()) + '.',
      waiting:'Your answer is queued. Undo to change it before delivery.' }[delivered]
  }[q.state]
  return `<div class="article">
    <h1 tabindex="-1">${esc(q.title)}</h1>
    <div class="byline">${statusLine(q)}<span>${agentName(q)}</span><span>${age(q.askedAt) === 'now' ? 'Just now' : age(q.askedAt) + ' ago'}</span>
      <button data-do="context">Context ${icon('down')}</button></div>
    ${message ? `<p class="message ${delivered || ''}">${message}</p>` : ''}
    ${q.answer?.note ? `<p class="message"><b>${q.answer.action === 'reply' ? 'Your reply' : 'Your note'}</b><br>${esc(q.answer.note)}</p>` : ''}
    ${q.recommended ? `<div class="recommend"><strong>${icon('check')}Recommended</strong><p>${esc(q.recommended)}</p></div>` :
      `<section class="terminal"><h2>${icon('terminal')}Latest terminal output</h2>
        <pre id="output" tabindex="-1">${esc(terminalLines(q).slice(-3).join('\n'))}</pre>
        ${q.state === 'open' ? field('Reply to ' + agentName(q, 'the agent'),'reply',draft(q).reply,'Write your reply') : ''}
      </section>`}
    ${q.proposals.length > 1 && q.state === 'open' ?
      `<details class="overview"><summary>${icon('down')}Review all ${q.proposals.length} picks</summary><div>${overview(q)}</div></details>` : ''}
    ${q.proposals.map(p => proposal(q,p)).join('')}
    </div>${context(q)}`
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
    ${items.length ? `<span class="position">${items.indexOf(q)+1} of ${items.length}</span>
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
  if (!shortcuts) document.querySelectorAll('kbd').forEach(el => el.hidden = true)
  if (reset && panel === 'editor') {
    const heading = $('h1') || $('main .empty button')
    heading.focus({preventScroll:true})
    $('.selected')?.scrollIntoView({block:'nearest'})
  }
}

function select(q, surface = 'editor') {
  current = q
  if (q) {
    view = group(q)
    collapsed.delete(q.project.id)
  }
  active = 1
  composing = false
  showNote = !!q && q.state === 'open' && !!draft(q).note
  panel = surface
  render(true)
  if (surface === 'list') ($('.question[aria-current]') || $('.tabs [aria-pressed="true"]')).focus()
}
function move(by) {
  const items = list()
  if (items.length) select(items[(items.indexOf(current) + by + items.length) % items.length], panel)
}
function advance(q) {
  const items = list()
  const index = items.indexOf(q)
  return () => select(items[index + 1] || items.find(item => item !== q), panel)
}
function receipts() {
  $('#receipts').innerHTML = [...pending].map(([id]) => {
    const q = find(id)
    return `<div class="receipt"><span>${esc(q.project.name)} · ${esc(q.workspace.name)}<b>Sending in <time data-id="${id}">8</time>s</b></span>
      <button data-do="undo" data-id="${id}" aria-label="Undo answer for ${esc(q.workspace.name)}">${icon('undo')}Undo</button></div>`
  }).join('')
}
function send(q, action) {
  if (pending.has(q.id)) return
  const next = advance(q)
  const d = draft(q)
  if (action !== 'retry') {
    if (q.state !== 'open' || (action === 'reply' && !d.reply.trim())) return
    const reply = action === 'reply'
    const revised = Object.values(d.picks).some(id => id !== 'a') || d.note.trim() || Object.values(d.notes).some(s => s.trim())
    q.answer = {
      action: reply ? 'reply' : revised ? 'revise' : 'go',
      picks: reply ? {} : {...d.picks}, notes: reply ? {} : {...d.notes},
      note: (reply ? d.reply : d.note).trim(), at: Date.now(), delivered: 'waiting'
    }
  } else {
    q.answer.delivered = 'waiting'
    q.answer.at = Date.now()
  }
  q.state = 'answered'
  pending.set(q.id, {due: Date.now() + 8000, retry: action === 'retry', reply: action === 'reply'})
  receipts()
  if (action === 'retry') {
    view = 'open'
    select(list()[0])
  } else if (current !== q) sidebar()
  else next()
}
function tick() {
  let changed = false
  for (const [id, entry] of pending) {
    const seconds = Math.ceil((entry.due - Date.now()) / 1000)
    if (seconds > 0) {
      $('#receipts time[data-id="' + id + '"]').textContent = seconds
      continue
    }
    const q = find(id)
    q.answer.delivered = 'yes'
    pending.delete(id)
    receipts()
    $('#announce').textContent = q.workspace.name + ' answer delivered.'
    if (q === current) render()
    changed = true
  }
  for (const q of questions) {
    if (q.state !== 'snoozed' || q.snoozedUntil > Date.now()) continue
    q.state = 'open'
    delete q.snoozedUntil
    if (current === q || (!current && view === 'open')) select(q, panel)
    changed = true
  }
  if (changed) sidebar()
}
setInterval(tick, 500)

let returnFocus
function closePopup() {
  $('#popup')?.remove()
  menu = ''
  returnFocus?.focus()
}
function popup(type, html) {
  menu = type
  returnFocus = document.activeElement
  const box = document.createElement('dialog')
  box.id = 'popup'
  box.className = type
  box.setAttribute('aria-label', {later:'Snooze until', help:'Keyboard shortcuts', image:'Route preview'}[type])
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
  draft(current).picks[active] = button.value
  for (const el of section.querySelectorAll('.option')) el.setAttribute('aria-pressed', String(el === button))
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
  if (key === 'reply') updateSend()
})
document.addEventListener('change', e => {
  if (e.target.type === 'checkbox') {
    shortcuts = e.target.checked
    document.querySelectorAll('main kbd').forEach(el => el.hidden = !shortcuts)
  }
})
document.addEventListener('focusin', e => {
  const section = e.target.closest('.proposal')
  if (section) active = Number(section.dataset.n)
})
document.addEventListener('click', e => {
  const button = e.target.closest('button')
  if (!button) return
  const {do: action, id} = button.dataset
  const value = button.value, q = current
  switch (action) {
    case 'theme':
      theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'
      setTheme()
      break
    case 'view':
      view = value
      select(list()[0], panel)
      if (panel === 'list') $('.tabs [aria-pressed="true"]').focus()
      break
    case 'open': select(find(id)); break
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
      $('.project[value="' + value + '"]').focus()
      break
    case 'context': $('#context').focus(); $('#context').scrollIntoView(); break
    case 'quick': {
      const target = find(id)
      draft(target).picks[1] = value
      send(target, 'pick')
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
    case 'go': case 'send': case 'retry': send(q, action === 'send' ? 'reply' : action); break
    case 'undo': {
      const entry = pending.get(id)
      if (!entry) break
      const target = find(id)
      pending.delete(id)
      if (entry.retry) target.answer.delivered = 'failed'
      else {
        target.state = 'open'
        delete target.answer
      }
      receipts()
      select(target)
      if (entry.reply) {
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
      const next = advance(q)
      q.state = 'snoozed'
      q.snoozedUntil = Date.now() + Number(value) * 60000
      next()
      $('#announce').textContent = 'Snoozed until ' + time(q.snoozedUntil)
      break
    }
    case 'wake':
      q.state = 'open'
      delete q.snoozedUntil
      select(q)
      break
    case 'image':
      popup('image', `<header><strong>Detour via Juniper</strong>${tool('close','Close','close')}</header><img src="./route.svg" alt="Trains skip Harbor and pass through Juniper between Pier and Hill.">`)
      break
    case 'terminal': {
      const open = button.getAttribute('aria-expanded') !== 'true'
      button.setAttribute('aria-expanded', String(open))
      button.innerHTML = icon('terminal') + (open ? 'Show last lines' : 'Open terminal')
      $('.terminal h2').innerHTML = icon('terminal') + (open ? 'Simulated terminal' : 'Latest terminal output')
      const lines = terminalLines(q)
      $('#output').textContent = (open ? lines : lines.slice(-3)).join('\n')
      $('#output').focus()
      break
    }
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
narrow.onchange = () => { panel = narrow.matches ? 'list' : 'editor'; render() }
render()
