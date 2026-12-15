export type FlowStatus = 'running' | 'done' | 'failed' | 'stopped'

export type FlowAgent = {
  /** The id `agent.spawn` answered, which every event of its loop carries as `agentId`. */
  id: string
  /** The agent whose loop spawned it; absent when the main conversation did. */
  parentId?: string
  /** What SendMessage addresses it by, when the call gave one. */
  name?: string
  type: string
  description: string
  model?: string
  isBackground: boolean
  status: FlowStatus
  startedAt: number
  endedAt?: number
  toolCalls: number
  /** The latest tool names it ran, oldest first, at most a few. */
  recentTools: string[]
}

/** Who an exchange goes from or to: an agent id, `main` for the main conversation, or a name no listed agent carries. */
export type FlowParty = string

export type FlowExchange = {
  id: string
  at: number
  kind: 'spawn' | 'message' | 'report'
  from: FlowParty
  to: FlowParty
  /** The prompt, message or report, cut to a few hundred characters. */
  text: string
  /** A report's outcome. */
  status?: 'completed' | 'failed' | 'stopped'
}

declare module 'claude-code' {
  interface PluginState {
    'agent-flow': {
      /** Every agent heard since the session started or was cleared, oldest first. */
      agents: FlowAgent[]
      /** The latest exchanges, oldest first, capped. */
      exchanges: FlowExchange[]
      /** The clock the elapsed times are drawn against, moved each second while an agent runs. */
      now: number
      /** Whether the Derniers échanges section is open; it starts closed. */
      isRecentOpen: boolean
    }
  }
}
