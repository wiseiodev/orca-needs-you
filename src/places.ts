import type { OrcaWorkerApi } from 'orca/worker'
import type { Ask } from './protocol.ts'

/** What we know of an agent before Orca tells us the rest. */
export type Origin = { kind: string; cwd?: string; workspaceId: string | null; terminalId: string | null; sessionId: string | null }

type Host = OrcaWorkerApi['host']
type Workspace = Awaited<ReturnType<typeof listWorkspaces>>[number]
type Agent = Awaited<ReturnType<typeof listAgents>>[number]

const CLIENTS: Record<string, string> = { 'claude-code': 'claude', 'codex-mcp-client': 'codex', 'antigravity-client': 'antigravity' }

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

const findAgent = (agents: Agent[], { terminalId, sessionId }: { terminalId: string | null; sessionId: string | null }) =>
  agents.find((agent) => terminalId && agent.terminalId === terminalId) ?? agents.find((agent) => sessionId && agent.sessionId === sessionId)

/** Finds the project, the workspace and the agent of a question. */
export async function locate(host: Host, origin: Origin) {
  const [workspaces, { projects }] = await Promise.all([listWorkspaces(host), host.call('project.list')])
  let workspace = findWorkspace(workspaces, origin.workspaceId, origin.cwd)
  let agent = workspace && findAgent(await listAgents(host, workspace.id), origin)
  // Codex gives its server no Orca variables, and may run in another folder. Its session still tells where it is.
  if (!agent && origin.sessionId && !origin.terminalId) {
    for (const other of workspaces) {
      agent = findAgent(await listAgents(host, other.id).catch(() => []), origin)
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

/** The agent of a question as Orca lists it now, or undefined when it ended. */
export async function running(host: Host, { workspace, agent }: Ask) {
  const known = findWorkspace(await listWorkspaces(host), workspace.id)
  return known && findAgent(await listAgents(host, known.id), agent)
}
