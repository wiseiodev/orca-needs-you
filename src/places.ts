import type { OrcaWorkerApi } from 'orca/worker'
import type { Ask } from './protocol.ts'

/** What we know of an agent before Orca tells us the rest. */
export type Origin = { kind: string; cwd?: string; workspaceId: string | null; terminalId: string | null; sessionId: string | null }

type Host = OrcaWorkerApi['host']
type Workspace = Awaited<ReturnType<typeof listWorkspaces>>[number]
type Agent = Awaited<ReturnType<typeof listAgents>>[number]

const CLIENTS: Record<string, string> = { 'claude-code': 'claude', 'codex-mcp-client': 'codex', 'antigravity-client': 'antigravity' }

/** The agents that Orca opens again with their earlier conversation, each tried with the installed agent. */
const RESUMABLE = ['claude', 'codex'] as const

export const listWorkspaces = async (host: Host) => (await host.call('workspace.list')).workspaces
export const listAgents = async (host: Host, workspaceId: string) => (await host.call('agents.list', { workspaceId })).agents
export const needsPerson = (agent: Agent | undefined) => agent?.state === 'blocked' || agent?.state === 'waiting'
export const isLocal = ({ hostId }: Workspace) => hostId === null || hostId === 'local'

/** Orca names a workspace in its environment as `<project id>::<path>`, and in its list by another id. */
export function findWorkspace(workspaces: Workspace[], id: string | null | undefined, cwd = '') {
  const inside = workspaces.filter(({ path }) => cwd === path || cwd.startsWith(`${path}/`))
  return workspaces.find((workspace) => workspace.id === id || id?.endsWith(`::${workspace.path}`))
    ?? inside.sort((one, two) => two.path.length - one.path.length)[0]
}

/** An agent is found by its terminal first, then by its session. */
const findAgents = (agents: Agent[], { terminalId, sessionId }: { terminalId: string | null; sessionId: string | null }) => [
  ...agents.filter((agent) => terminalId && agent.terminalId === terminalId),
  ...agents.filter((agent) => sessionId && agent.sessionId === sessionId)
]

/** Finds the project, the workspace and the agent of a question. */
export async function locate(host: Host, origin: Origin) {
  const [workspaces, { projects }] = await Promise.all([listWorkspaces(host), host.call('project.list')])
  let workspace = findWorkspace(workspaces, origin.workspaceId, origin.cwd)
  let agent = workspace && findAgents(await listAgents(host, workspace.id), origin)[0]
  // Codex gives its server no Orca variables, and may run in another folder. Its session still tells where it is.
  if (!agent && origin.sessionId && !origin.terminalId) {
    for (const other of workspaces) {
      agent = findAgents(await listAgents(host, other.id).catch(() => []), origin)[0]
      if (agent) {
        workspace = other
        break
      }
    }
  }
  const folder = origin.cwd?.split('/').pop() || 'Unknown workspace'
  const project = projects.find(({ id }) => id === workspace?.projectId)
  return {
    project: { id: project?.id ?? workspace?.id ?? folder, name: project?.name ?? workspace?.project ?? workspace?.name ?? folder },
    workspace: { id: workspace?.id ?? '', name: workspace?.name ?? folder, branch: workspace?.branch ?? null },
    agent: {
      kind: agent?.agent ?? CLIENTS[origin.kind] ?? origin.kind,
      title: agent?.title ?? null,
      terminalId: agent?.terminalId ?? origin.terminalId,
      sessionId: agent?.sessionId ?? origin.sessionId
    },
    task: agent?.task?.title ?? agent?.title ?? null,
    waits: needsPerson(agent)
  }
}

/** The agent of a question as Orca lists it now: more than once when it was opened again, not at all when it ended. */
export async function running(host: Host, { workspace, agent }: Ask) {
  const known = findWorkspace(await listWorkspaces(host), workspace.id)
  return known ? findAgents(await listAgents(host, known.id), agent) : []
}

export type Session = { workspaceId: string; agent: (typeof RESUMABLE)[number]; sessionId: string }

/**
 * The earlier conversation in which an answer can open a closed agent again, or undefined when it cannot. An agent in
 * Orca's chat has no terminal, and Orca would open a second agent beside an open chat.
 */
export async function resumable(host: Host, { source, agent, workspace }: Ask): Promise<Session | undefined> {
  const kind = RESUMABLE.find((known) => known === agent.kind)
  if (source !== 'tool' || !kind || !agent.sessionId || !agent.terminalId) return
  const known = findWorkspace(await listWorkspaces(host), workspace.id)
  return known && { workspaceId: known.id, agent: kind, sessionId: agent.sessionId }
}
