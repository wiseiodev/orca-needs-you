// Markdown that agents write, as safe HTML. Everything is escaped first, so an agent can add no HTML of its own.

export const esc = (value) => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;')

const link = (url, label) => `<a href="${url}" data-url>${label}</a>`

/** Bold, italic and code. With `links`, web addresses too: not inside a button, where a link cannot work. */
export function inline(text, links = false) {
  const kept = []
  const keep = (html) => `\u0000${kept.push(html) - 1}\u0000`
  const restore = (html) => html.replace(/\u0000(\d+)\u0000/g, (_, index) => restore(kept[index]))
  return restore(esc(String(text).replaceAll('\u0000', ''))
    .replace(/`([^`\n]+)`/g, (_, code) => keep(`<code>${code}</code>`))
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => (links ? keep(link(url, label)) : label))
    .replace(/https?:\/\/(?:(?!&(?:quot|gt|lt);)[^\s\u0000])+[^\s\u0000.,:!?)*]/g, (url) => (links ? keep(link(url, url)) : url))
    .replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])([*_])(\S(?:[^*_\n]*\S)?)\2(?=[\s).,;:!?]|$)/g, '$1<i>$3</i>'))
}

const ITEM = /^\s*(?:[-*+]|(\d+)[.)])\s+/
const FENCE = /^\s*(```|~~~)/
const HEADING = /^#{1,6}\s+/
const RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)+\|?\s*$/
const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((cell) => inline(cell.trim().replaceAll('\\|', '|'), true))

/** Paragraphs, lists, tables and code blocks. */
export function markdown(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n')
  const isTable = (at) => lines[at].includes('|') && RULE.test(lines[at + 1] ?? '')
  const starts = (at) => ITEM.test(lines[at]) || FENCE.test(lines[at]) || HEADING.test(lines[at]) || isTable(at)
  const html = []
  let at = 0
  while (at < lines.length) {
    const line = lines[at]
    const fence = line.match(FENCE)?.[1]
    if (!line.trim()) at += 1
    else if (fence) {
      const from = at + 1
      for (at = from; at < lines.length && !lines[at].trim().startsWith(fence);) at += 1
      html.push(`<pre><code>${esc(lines.slice(from, at).join('\n'))}</code></pre>`)
      at += 1
    } else if (HEADING.test(line)) {
      html.push(`<p><b>${inline(line.replace(HEADING, ''), true)}</b></p>`)
      at += 1
    } else if (isTable(at)) {
      const head = cells(line)
      const rows = []
      for (at += 2; at < lines.length && lines[at].includes('|'); at += 1) rows.push(cells(lines[at]))
      const row = (tag, items) => `<tr>${items.map((item) => `<${tag}>${item}</${tag}>`).join('')}</tr>`
      html.push(`<div class="table" tabindex="0" role="region" aria-label="Table"><table>${row('th', head)}${rows.map((items) => row('td', items)).join('')}</table></div>`)
    } else if (ITEM.test(line)) {
      const start = line.match(ITEM)[1]
      const items = []
      for (; at < lines.length && lines[at].trim() && (ITEM.test(lines[at]) || /^\s/.test(lines[at])); at += 1) {
        if (ITEM.test(lines[at])) items.push(lines[at].replace(ITEM, ''))
        else items[items.length - 1] += `\n${lines[at].trim()}`
      }
      const tag = start ? 'ol' : 'ul'
      html.push(`<${tag}${start > 1 ? ` start="${Number(start)}"` : ''}>${items.map((item) => `<li>${inline(item, true)}</li>`).join('')}</${tag}>`)
    } else {
      const from = at
      for (at += 1; at < lines.length && lines[at].trim() && !starts(at);) at += 1
      html.push(`<p>${inline(lines.slice(from, at).map((part) => part.replace(/^\s*>\s?/, '')).join('\n'), true)}</p>`)
    }
  }
  return html.join('')
}
