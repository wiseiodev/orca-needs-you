# Needs You

Every question of every agent on one list, with the whole context, answered in one press. A plugin for [Orca](https://github.com/stablyai/orca).

You run several agents, leave for some hours and come back. Each agent waits for something else, and the reason is far up in its terminal. Needs You collects those questions from all projects. Each one says what is true now, what the agent found, what it recommends, and what happens with each choice.

![A decision with its recommendation, the choices and the context beside it](docs/decision.png)

## What it does

- **An `ask` tool for agents.** Orca gives it to the agents that it starts. A question without context goes back to the agent with a list of what is missing.
- **A sidebar list.** All open questions, grouped by project. The agents that stand still come first. You can answer a yes or no question in its row.
- **A decision page.** The whole question, with evidence, notes and a free reply. **Go** accepts everything as recommended.
- **Eight seconds to undo.** The worker holds the answer, so you can close the screen.
- **Answers that arrive.** The answer is the result of the tool call when the agent still waits. Otherwise it is one message in the agent's terminal or chat. When that fails, the screen says why, and you can try again.
- **An answer opens a closed agent again.** When Claude Code or Codex closed before you answered, its question stays on the list. Your answer opens the agent in the same workspace, in the background, with its earlier conversation, and is its next message.
- **Agents that ask in another way.** Needs You also shows the questions of the agents' own question tools, and agents that wait in their terminal without a question.
- **A count** in the status bar, the command **Open Needs You**, and a notification when an agent stands still for your answer.

It makes no network requests, runs no model and collects no data.

## Install

You need Orca 1.4.324 or newer on macOS or Linux, and Node.js 22.14 or newer. On Linux the command is `orca-ide` in place of `orca`.

1. Run `orca plugin install wiseiodev/orca-needs-you`. Orca installs nothing yet. It lists the access and prints the command that approves it.
2. Read the list, then run that command.
3. Start your agents again. An agent reads its tools only when it starts.

**Antigravity** needs one more step for its terminals, because Orca does not edit its settings without your word. Open Settings, MCP servers, **needs-you**, turn on Antigravity and choose Allow.

**OpenCode** is sometimes missing from Orca's list of agents after its own installer put it in `~/.opencode/bin`. Add that folder to the `PATH` of your login shell, for example in `~/.zprofile`, and restart Orca.

## Access

| Access | Why |
| --- | --- |
| Run its own code (`trusted-worker`) | Holds the list, talks to the `ask` tool over a local socket and runs the `orca` command |
| `workspace:read` | Finds the project, workspace and branch of each question |
| `workspace:write` | Opens the decision page, a file that is evidence, or the terminal of an agent |
| `agent:read` | Sees which agent asks, which one waits and which one has ended |
| `agent:launch` | Opens a closed agent again in its earlier conversation, only when you answer its question |
| `terminal:read` | Shows the last lines of an agent that waits without a question |
| `notifications:show` | Tells you when an agent stands still for your answer |
| `storage:own` | Keeps questions, answers and drafts through a restart |
| Events and hooks: `agent.status.changed`, `agent.tool.before`, `agent.tool.after` | Reads the questions of the agents' own question tools. It never changes or stops a tool call |

Good to know:

- It types your answers into terminals with Orca's own `orca terminal send` command. It checks first that the agent still runs there.
- It sends answers to a chat with `orca agent send`. When Orca's reply gets lost, it repeats the answer only with the request ID that Orca gave, so the answer arrives once. When Orca cannot tell whether an answer arrived, nothing goes out again until you try again.
- It opens an agent again only when that agent does not run. When you opened it yourself, the answer goes there. When its earlier conversation is lost, it types nothing and says why.
- An agent that Orca put to sleep counts as closed, so your answer opens it again too.
- When an agent cannot open again, its question ends as **Agent gone**, as before: another kind of agent, one in Orca's chat, one without a session ID, or one whose workspace you removed. Questions from the agents' own question tools always end that way.
- It never answers a permission or trust menu. To answer a question that Claude Code shows in its own menu, it presses Escape on that menu and then sends your answer as a message.
- It writes to `~/.orca/needs-you/` (the tool and its socket) and to `.needs-you/` in the workspace where you open the decision page. Git ignores that folder.
- The screens show pictures and files only when a question names them.

## Agents

**Proven** means that it ran on a Mac with the installed agent and a stand-in for the model. **Read** means that Orca 1.4.324's code does it, and nobody ran it here yet.

| | Claude Code 2.1.358 | Codex 0.180.0 | Antigravity 1.6.4 | OpenCode 1.18.34 |
| --- | --- | --- | --- | --- |
| Runs `ask` and gets the answer as its result | Proven | Proven | Proven | Proven |
| Gets the tool from Orca in a terminal | Read | Read | Read, after you choose Allow | Read |
| Gets the tool from Orca in the chat | Read | Read | Read | Read |
| Longest wait for a result without a setting | 30 minutes, and longer with progress messages, proven | 5 minutes, proven | 3 minutes, proven | 1 minute, and longer with progress messages, proven |
| Needs You waits | 25 minutes | 4 min 45 s | 2 min 50 s | 25 minutes |
| Orca reports that it waits | Proven | Read | Read | Read |
| Its own question tool is on the list | Read | Read | Read | Not possible: Orca reports only that it waits, so it shows as an agent without a question |
| Answer as a message in the terminal | Proven | Proven | Read | Read |
| Answer as a message in the chat | Proven | Proven | Read | Read |
| Opens again with your answer after it closed | Proven | Proven | No | No |

When the wait ends, the question stays on your list. The agent ends its turn, and your answer arrives as a message. Other agents show up too, with the name that Orca gives them.

An agent on another computer (SSH) cannot use `ask`, because the list lives on this one.

## Develop

```sh
npm install
orca plugin types .      # the typings that Orca ships
npm run typecheck
orca plugin validate .
orca plugin test .
node mock/serve.mjs      # the screens in a plain browser, with invented questions
```

| Folder | What is in it |
| --- | --- |
| `server/` | The `ask`, `check` and `withdraw` tools: a stdio MCP server without dependencies |
| `src/` | The worker. `protocol.ts` is the contract with the screens |
| `ui/` | The sidebar and the decision page |
| `mock/` | Invented questions and a stand-in for Orca |
| `proofs/` | Scripts that run the installed agents against a local stand-in for the model, at no cost |

MIT. The idea of an inbox for agents in Orca comes from [orca-agent-inbox](https://github.com/anthony-fp/orca-agent-inbox). No code was copied.
