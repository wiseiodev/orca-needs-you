// Invented questions, one for each state that a screen can meet. Times are relative to now.

/** @returns {import('../src/protocol').Ask[]} */
export function sampleAsks(now = Date.now()) {
  const projects = ['Switchyard', 'Fablepress', 'Tidepool', 'Kilnbox']
  const agents = {
    'night-service': 'codex', platforms: 'claude', covers: 'antigravity', footnotes: 'opencode',
    buoys: 'codex', tides: 'claude', glaze: 'unknown', tiles: 'claude',
    proofs: 'claude', firings: 'claude', units: 'codex', palette: 'claude', express: 'codex'
  }
  function ask(id, project, minutes, workspace, title, task, recommended, proposals, extra) {
    return {
      id, project: { id: String(project), name: projects[project] },
      workspace: { id, name: workspace, branch: 'feat/' + id },
      agent: { kind: agents[id], title: workspace, terminalId: 'term-' + id, sessionId: null },
      source: 'tool', askedAt: now - minutes * 60000,
      task, title, recommended, proposals, blocking: true, state: 'open', ...extra
    }
  }
  function proposal(n, text, why, ...options) {
    return { n, text, why, alternatives: options.map(([text, result, cost], i) =>
      ({ id: 'abcdefg'[i], text, result, ...(cost && { cost }) })) }
  }
  function binary(yes, no) {
    return [proposal(1, yes, null, ['Yes', yes], ['No', no])]
  }
  function answered(minutes, delivered, pick = 'a', problem) {
    return { state: 'answered', blocking: false, answer: {
      action: pick === 'a' ? 'go' : 'revise', picks: { 1: pick }, notes: {}, note: '',
      at: now - minutes * 60000, delivered, ...(problem && { problem })
    } }
  }

  return [
    ask('night-service', 0, 4, 'Route planner', 'How should we handle the night closure?',
      'Update the journey planner for the Harbor tunnel repairs.',
      'Reroute night trains via Juniper and add 8 minutes to trips. Daytime service stays the same.', [
        { ...proposal(1, 'Send trains through Juniper', 'Juniper has a free platform all night. A transfer at Pier requires a walk between platforms.',
          ['Via Juniper', 'Keep a direct train. The trip takes 8 minutes longer.'],
          ['Transfer at Pier', 'Arrive 3 minutes sooner, with one change.', 'The footbridge has stairs.'],
          ['Suspend the route', 'Remove all through trips until the tunnel reopens.']),
          evidence: [{ label: 'Journey time calculation', code: 'const detour = ["Pier", "Juniper", "Hill"];\nconst extraMinutes = 26 - 18;' }] },
        proposal(2, 'Start the detour at 10 PM', 'The final train needs 12 minutes to clear the tunnel before work starts at 10:15 PM.',
          ['10:00 PM', 'Leave a 3-minute buffer before the crew arrives.'],
          ['9:45 PM', 'Give the crew more time. One extra train takes the detour.']),
        proposal(3, 'Show the change before checkout', 'The detour matters most when people compare arrival times.',
          ['On search results', 'Show the new arrival time before riders pick a train.'],
          ['At checkout', 'Keep results compact. Riders see the delay after choosing.']),
        proposal(4, 'Honor existing tickets', 'The detour stays in the same fare zone.',
          ['Keep tickets valid', 'Riders can use the original barcode.'],
          ['Issue new tickets', 'Send an updated time and barcode to each rider.']),
        proposal(5, 'Keep the last connection', 'The last ferry departs six minutes after the usual arrival.',
          ['Hold the ferry', 'Move the final ferry departure back 8 minutes.'],
          ['Keep the schedule', 'Remove the ferry from suggested connections.']),
        proposal(6, 'Notify affected riders only', 'Daytime trains will still use the tunnel.',
          ['Match by departure', 'Send an alert to the 83 riders on late trains.'],
          ['Notify the whole line', 'Include 420 riders whose trips stay the same.']),
        proposal(7, 'Restore the route after inspection', 'The crew expects to finish by 5 AM but has no confirmed clearance time.',
          ['Wait for clearance', 'Keep the detour until the crew confirms the tunnel is open.'],
          ['At 5 AM', 'Restore the timetable automatically. A late inspection needs a manual override.'])
      ], {
        now: 'The Harbor tunnel closes from 10 PM to 5 AM. The planner still sends six trains through it.',
        found: 'I compared **3 routes** against the last timetable. Juniper is the only direct route with step-free access.',
        waiting: 'The new timetable is on hold.',
        evidence: [{ label: 'Detour via Juniper', image: 'route.svg' },
          { label: 'Night service rule', path: 'src/routes/night.ts', line: 84, code: 'if (hour >= 22 || hour < 5) {\n  return via("Harbor")\n}' }],
        decisions: ['Keep the current fares.', 'Use local station time for all cutoffs.'],
        doneWhen: ['All six late departures avoid the tunnel.', 'Daytime journeys match the old timetable.']
      }),
    ask('platforms', 0, 17, 'Station signs', 'Show platform numbers on tickets?', 'Refresh the mobile ticket.',
      'Print the platform next to the departure time.', binary('Show the assigned platform.', 'Leave the platform off the ticket.'),
      { source: 'question-tool', now: 'Riders have to reopen the planner to see their platform.', found: 'All **14 stations** publish platform assignments.', waiting: 'The ticket layout is waiting.' }),
    ask('covers', 1, 9, 'Cover export', 'Which cover size should we export?', 'Prepare the autumn catalog.',
      'Export a 2× cover for sharp thumbnails on high-density screens.', [
        proposal(1, 'Export at twice the display size', 'A 1× file shows jagged edges on the smallest type.',
          ['2× cover', 'Save a 960 px image at 182 KB.'], ['1× cover', 'Cut the file to 64 KB. Fine print looks softer.'])
      ], { waiting: 'The catalog build is paused.', now: 'The shelf displays covers at 480 px.', found: 'The 2× sample fits the **200 KB** limit.' }),
    ask('footnotes', 1, 2, 'Reader', 'Fold long footnotes on the page?', 'Make citations easier to follow in narrow columns.',
      'Fold notes longer than four lines and keep a link back to the citation.', binary('Fold long footnotes.', 'Show every footnote in full.'),
      { blocking: false, now: 'A single note can push the next paragraph more than a screen away.',
        found: 'In chapter 12, one note runs to 39 lines at the smallest width. It includes two citations and an excerpt from the original edition. Moving the entire note to the end of the book would separate the source from the claim. A short preview preserves the first sentence and lets readers expand the rest without losing their position.\n\nI also checked keyboard navigation. Closing the note returns focus to the reference, even when the reader has increased the type size to 200%.' }),
    ask('buoys', 2, 14, 'Buoy import', 'Agent waiting in terminal', 'Import the latest buoy readings.', '', [],
      { source: 'terminal', waiting: 'The import stopped before saving any readings. The agent left no question or choices.',
        evidence: [{ label: 'Terminal output', code: '$ import-buoys --latest\nLoading station registry…\n28 stations found\nReading buoy observations…\n26 stations matched\n2 stations have no coordinates' }] }),
    ask('tides', 2, 21, 'Chart labels', 'Which time zone should charts use?', 'Label tide predictions.',
      'Use station time and show its offset beside the date.', [
        proposal(1, 'Use the station clock', 'The printed tables follow the local harbor clock.',
          ['Station time', 'Charts match posted tide tables.'], ['Device time', 'Travelers see tides in their own time zone.'])
      ], { blocking: false, now: 'The app shows UTC on every chart.', waiting: 'The agent can still update the chart colors.' }),
    ask('glaze', 3, 26, 'Glaze index', 'Merge duplicate glaze names?', 'Clean the recipe collection.',
      'Combine 12 pairs with identical formulas and preserve both names as aliases.', binary('Merge matching formulas.', 'Keep separate entries.'),
      { found: 'I checked the weights of every ingredient. **12 pairs** match exactly.', waiting: 'The index rebuild is paused.' }),
    ask('firings', 3, 43, 'Kiln log', 'Keep failed firings in the log?', 'Print the kiln log for the studio wall.',
      'Keep all 9 failed firings and mark each one with its cause.', [
        proposal(1, 'Keep the failed firings', 'Seven of the nine failed for the same reason: the lid opened above 200 °C.',
          ['Keep them', 'The log shows 61 firings, 9 of them with a cause.'], ['Leave them out', 'The log shows 52 firings. Nobody sees why the lid matters.'])
      ], { reopens: true, now: 'The log lists every firing, without a sign that some failed.', found: 'I compared the log with the temperature curves. **9 of 61 firings** stopped early.', waiting: 'The print is on hold.' }),
    ask('tiles', 3, 57, 'Test tiles', 'Archive last season’s tiles?', 'Organize the sample library.',
      'Move 42 tiles to the archive. Their photos stay searchable.', binary('Archive the old tiles.', 'Leave all tiles on display.'),
      { state: 'snoozed', snoozedUntil: now + 3600000, now: 'Older samples fill two rows on the first screen.' }),
    ask('proofs', 1, 64, 'Print proofs', 'Include crop marks in the proof?', 'Prepare the paperback proof.',
      'Add trim guides outside the print area.', binary('Add crop marks.', 'Keep a clean edge.'), answered(11, 'failed', 'a', 'The agent shows a menu that only you can answer. Open the terminal, answer it there, then try again.')),
    ask('units', 2, 90, 'Wave report', 'Round heights to whole meters?', 'Revise the coastal summary.',
      'Round readings to simplify the daily report.', binary('Show whole meters.', 'Keep one decimal place.'), answered(32, 'yes', 'b')),
    ask('palette', 3, 118, 'Sample cards', 'Sort samples by firing temperature?', 'Group the sample cards.',
      'Show low-fire samples first.', binary('Sort by temperature.', 'Keep the existing order.'), { state: 'gone', blocking: false }),
    ask('express', 0, 160, 'Express stops', 'Add a stop at Park?', 'Check the express timetable.',
      'Add Park between Pier and Hill.', binary('Include Park.', 'Skip Park.'), { state: 'withdrawn', blocking: false })
  ]
}

/** 40 open questions with names and texts that are too long, to see what breaks. */
export function longAsks(now = Date.now()) {
  const kinds = ['claude', 'codex', 'antigravity', 'opencode', 'grok', 'an-agent-with-a-remarkably-long-name']
  const table = '| Shelf | Jars | Weight |\n| --- | ---: | ---: |\n| North wall, upper | 118 | 41.2 kg |\n| South wall | 9 | 3.05 kg |'
  return Array.from({ length: 40 }, (_, i) => {
    const project = i % 7
    const long = i % 3 === 0
    return {
      id: `long-${i}`,
      project: { id: `long-project-${project}`, name: project === 1 ? 'the-unreasonably-long-name-of-a-monorepo-for-greenhouse-irrigation-controllers' : ['Pantry', '', 'Übersee', '温室', 'greenhouse', 'x', 'Seed bank'][project] },
      workspace: { id: `w${i}`, name: long ? 'investigate-why-the-second-irrigation-valve-does-not-close-after-midnight' : `task ${i}`, branch: long ? 'fix/investigate-why-the-second-irrigation-valve-does-not-close-after-midnight-in-winter' : null },
      agent: { kind: kinds[i % kinds.length], title: null, terminalId: `t${i}`, sessionId: null },
      source: 'tool', askedAt: now - i * i * 90_000, state: 'open', blocking: i % 4 !== 0,
      task: 'Find out why the **second valve** stays open. See https://greenhouse.example/logs/2026/12/27?valve=2&from=00:00.',
      title: long ? 'Should `valve_2` close by the clock at 00:15, or only after the moisture sensor in bed 14 reports two readings above 61 % in a row?' : 'Close the valve by the clock?',
      recommended: 'The valve closes at 00:15 **every night**, also when the sensor is silent.',
      now: 'The valve stays open until somebody closes it.',
      found: `## What I measured\n\nThe sensor went silent **11 times** in 30 nights:\n\n1. 7 times after rain\n2. 4 times without a reason\n\n${table}\n\n\`\`\`\nvalve_2 open 23:50:00 sensor=NaN controller=greenhouse-east-02.irrigation.example\n\`\`\`\n\n<b>This is not bold</b>, and [the log](https://greenhouse.example/log) is a link.`,
      waiting: 'The winter schedule waits.',
      evidence: [
        { label: 'The schedule', path: 'controllers/greenhouse/irrigation/east/schedules/winter-night-valve-schedule.ts', line: 1204, code: 'close(valve2, "00:15")' },
        { label: 'The log of the controller', url: 'https://greenhouse.example/log' }
      ],
      proposals: [
        { n: 1, text: 'Close by the clock', why: 'The clock never went silent.', alternatives: [
          { id: 'a', text: 'By the clock at 00:15', result: 'The bed gets 25 minutes of water every night.' },
          { id: 'b', text: 'By the sensor', result: 'The bed gets the exact amount, but 11 of 30 nights had no reading.', cost: 'A silent sensor floods the bed.' }
        ] },
        ...(long ? [{ n: 2, text: 'Which beds get the new schedule?', multiple: true, alternatives: ['Bed 14', 'Bed 15', 'Bed 16', 'All beds in the east wing, including those that nobody planted this winter'].map((name, at) => ({ id: 'abcd'[at], text: name, result: `${name} closes at 00:15.` })) }] : [])
      ],
      decisions: ['I kept the unit **litres**.'], doneWhen: ['The valve is closed at 00:16 on three nights.']
    }
  })
}
