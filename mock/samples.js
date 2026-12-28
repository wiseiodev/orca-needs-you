// Invented questions, one for each state a screen can meet.
const MINUTE = 60_000

/** @returns {import('../src/protocol').Ask[]} */
export function sampleAsks(now = Date.now()) {
  const orchard = { id: 'p1', name: 'orchard-map' }
  const tides = { id: 'p2', name: 'tide-clock' }
  const kiln = { id: 'p3', name: 'kiln-log' }
  const at = (project, name, kind, terminalId) => ({
    project,
    workspace: { id: `${project.id}/${name}`, name, branch: `feat/${name}` },
    agent: { kind, title: name, terminalId, sessionId: null }
  })
  const answer = (delivered, extra = {}) => ({
    action: 'go', picks: { 1: 'a' }, notes: {}, note: '', at: now - 4 * MINUTE, delivered, ...extra
  })
  const yesNo = (text, yes, no) => [
    { n: 1, text, alternatives: [{ id: 'a', text: 'Yes', result: yes }, { id: 'b', text: 'No', result: no }] }
  ]
  return [
    {
      id: 'rows', ...at(orchard, 'row-import', 'claude', 'term_rows'), source: 'tool', askedAt: now - 12 * MINUTE,
      state: 'open', blocking: true,
      task: 'Import the tree rows from the old survey file',
      title: 'How should the import treat the 14 trees without a row number?',
      recommended: 'Import all 212 trees now and list the 14 without a row on a check page.',
      now: 'The map is empty. The old survey file holds 212 trees.',
      found: '**14 trees** have no row number. 11 of them stand within 2 m of a known row.\n\nThe survey file has no other field that names the row.',
      waiting: 'The import stands still. The label printing waits for it.',
      evidence: [{ label: 'Rows without a number', path: 'data/survey.csv', line: 88, code: 'tree,row,variety\n88,,Russet\n89,,Russet' }],
      proposals: [
        {
          n: 1, text: 'Import the 14 trees without a row and list them on a check page.',
          why: 'Nothing is lost, and a person can set the rows in some minutes.',
          alternatives: [
            { id: 'a', text: 'Import and list them', result: 'All 212 trees are on the map. 14 show "row unknown".' },
            { id: 'b', text: 'Guess the nearest row', result: 'All trees have a row. 3 guesses are probably wrong.', cost: 'A wrong row is hard to find later.' },
            { id: 'c', text: 'Leave them out', result: '198 trees are on the map. The other 14 are only in the old file.' }
          ]
        },
        {
          n: 2, text: 'Keep the old tree numbers.',
          alternatives: [
            { id: 'a', text: 'Keep the numbers', result: 'The metal tags on the trees stay correct.' },
            { id: 'b', text: 'Number them again', result: 'The numbers have no gaps, but 212 tags are wrong.' }
          ]
        }
      ],
      decisions: ['Names of varieties are written with a capital letter.'],
      doneWhen: ['The map shows 212 trees.', 'The check page lists 14 trees.']
    },
    {
      id: 'zone', ...at(tides, 'summer-time', 'codex', 'term_zone'), source: 'tool', askedAt: now - 3 * MINUTE,
      state: 'open', blocking: false,
      task: 'Show the correct tide times in summer',
      title: 'Show harbor time to every visitor?',
      recommended: 'Show harbor time and name the zone beside it.',
      now: 'Visitors from other zones see their own time without a sign.',
      waiting: 'Nothing. The agent continues with the tests.',
      proposals: yesNo('Show harbor time with its zone.', 'Every visitor sees the time on the harbor wall.', 'Each visitor sees their own local time.')
    },
    {
      id: 'chart', ...at(tides, 'chart-colors', 'claude', 'term_chart'), source: 'question-tool', askedAt: now - 25 * MINUTE,
      state: 'open', blocking: true, task: 'Pick the chart colors', title: 'Which color marks high water?',
      recommended: 'Blue',
      proposals: [{ n: 1, text: 'Which color marks high water?', alternatives: [
        { id: 'a', text: 'Blue', result: 'It matches the printed tables.' }, { id: 'b', text: 'Green', result: 'It is easier to tell from the grid.' }
      ] }]
    },
    {
      id: 'stopped', ...at(kiln, 'sensor-read', 'codex', 'term_stopped'), source: 'terminal', askedAt: now - 8 * MINUTE,
      state: 'open', blocking: true, task: 'Read the kiln sensor', title: 'The agent waits in its terminal',
      recommended: '', proposals: [],
      evidence: [{ label: 'Last lines of the terminal', code: 'Allow the command?\n  read-sensor --port 3\n\n> 1. Yes   2. No' }]
    },
    {
      id: 'later', ...at(kiln, 'old-logs', 'claude', 'term_later'), source: 'tool', askedAt: now - 90 * MINUTE,
      state: 'snoozed', snoozedUntil: now + 45 * MINUTE, blocking: false, task: 'Clean the old logs', title: 'Delete logs from before last year?',
      recommended: 'Move them to an archive and delete nothing.', proposals: yesNo('Move old logs to an archive.', 'The list shows this year only.', 'The list stays as it is.')
    },
    {
      id: 'failed', ...at(orchard, 'label-print', 'claude', 'term_failed'), source: 'tool', askedAt: now - 40 * MINUTE,
      state: 'answered', blocking: true, task: 'Print the tree labels', title: 'Print labels on waterproof paper?',
      recommended: 'Use waterproof paper for all labels.', proposals: yesNo('Use waterproof paper.', 'Labels last for some years.', 'Labels cost half as much and last one season.'),
      answer: answer('failed', { problem: 'The terminal did not take the text. The agent shows a menu.' })
    },
    {
      id: 'sent', ...at(tides, 'moon-phase', 'codex', 'term_sent'), source: 'tool', askedAt: now - 30 * MINUTE,
      state: 'answered', blocking: false, task: 'Show the moon phase', title: 'Show the moon on the first page?',
      recommended: 'Show it beside the date.', proposals: yesNo('Show the moon beside the date.', 'Visitors see it at once.', 'It stays on the second page.'), answer: answer('yes')
    },
    {
      id: 'gone', ...at(kiln, 'alarm', 'claude', null), source: 'tool', askedAt: now - 120 * MINUTE,
      state: 'gone', blocking: true, task: 'Add a heat alarm', title: 'Ring the alarm at 1,250 °C?',
      recommended: 'Ring at 1,250 °C and again at 1,280 °C.', proposals: yesNo('Ring at two levels.', 'There is time to react.', 'It rings one time only.')
    }
  ]
}
