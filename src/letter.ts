import type { Answer, Ask } from './protocol.ts'

/** Text from a person or an agent goes into a terminal, so no key codes: only words, tabs and new lines. */
const plain = (text: string) => text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '').trim()

/** What the agent reads, as a tool result or as a message. */
export function letter(ask: Ask, answer: Answer): string {
  // An agent that waits without a question has no choices. It gets the person's own words.
  if (ask.source === 'terminal') return plain(answer.note)
  const lines = [`Answer from Needs You to your question "${ask.title}" (id ${ask.id}).`]
  if (answer.action === 'reply') lines.push('This is a reply, not a go. Do only what it says:', answer.note)
  else {
    lines.push(answer.action === 'revise' ? 'Go, with these choices and notes.' : ask.recommended ? 'Go, as you recommended.' : 'Go, with these choices.')
    for (const proposal of ask.proposals) {
      const picks = answer.picks[proposal.n].split(',')
      const chosen = proposal.alternatives.filter(({ id }) => picks.includes(id))
      lines.push(`${proposal.n}. ${proposal.text}`)
      lines.push(`   Choice: ${chosen.map(({ id, text, result }) => `${id.toUpperCase()}, ${text}${result ? ` (${result})` : ''}`).join(' + ')}`)
      if (answer.notes[proposal.n]) lines.push(`   Note: ${answer.notes[proposal.n]}`)
    }
    if (answer.note) lines.push(`Note for everything: ${answer.note}`)
  }
  return plain(lines.join('\n'))
}
