# Needs You in Orca

## Layout

Treat the queue and editor as adjacent panes. The sidebar uses a project tree, complete question titles and short status lines. A small mark with the project's first letter, in one of four colors, identifies each project in both panes. A question that an agent left without words shows its last terminal line in monospace with a terminal icon, so that it does not look like a question. A thin rule separates the queue from the decision.

The editor opens with the question and the effect of Go. A working column holds numbered proposals. An adjacent column holds the current state, findings and evidence. Keep the action bar visible while the decision scrolls. Under 760 px, put context in the reading order with a direct jump. At 320–420 px start with the queue and open decisions in place.

## Tokens

Use system UI text and system monospace for file locations, keys and code. Use 12px for metadata, 13–14px for controls, 15px for results, 17px for proposal headings and 24–30px for the question. Use tabular counts and times. Preserve natural wrapping.

Use 4px spacing increments, 6px control corners and 8px corners on related rows. The primary control is 38px high. Small targets are at least 26px. Keyboard focus uses a 2px outline.

| Role | Light | Dark |
| --- | --- | --- |
| Editor | #ffffff | #191b20 |
| Queue and toolbar | #f5f6f9 | #14161a |
| Text | #1c2029 | #f0f2f6 |
| Secondary | #555f70 | #abb4c3 |
| Rule | #dce0e7 | #353943 |
| Action and selection | #4b49c9 | #b4afff |
| Selected ground | #eeedff | #2c2a46 |
| Waiting | #925000 | #ffc276 |
| Delivered | #147055 | #75dab8 |
| Failure | #b1273a | #ff8e9c |

## Interaction

Use a filled letter and a check for the current pick. Keep the recommendation label attached to A. Reflect exceptions immediately in the action bar. Animate only the arrival of an answer receipt. Respect reduced motion. Keep Undo available for each queued answer. Every status must make sense without color.
