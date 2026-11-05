import type { Session } from '../session/index.js'
import type { Scope } from '../scope/index.js'
import { projectTurnBoundary } from '../projection.js'
import type { TurnBoundaryProjection } from '../projection.js'
import { EventBus } from '../../utils/index.js'

export type AgentStatus = 'idle' | 'running'

export interface AgentOptions {
  readonly provider?: string
  readonly model?: string
}

export interface Agent {
  readonly id: string
  readonly session: Session
  readonly scope: Scope
  readonly status: AgentStatus

  followup(content: string): Promise<void>
  steer(content: string): Promise<void>
  inject(content: string): void
  whenIdle(): Promise<void>
  cancel(reason?: string): void
}

export interface CreateAgentOptions {
  readonly sessionId: string
  readonly agentOptions?: AgentOptions
  readonly setup?: (agent: Agent) => void | Promise<void>
}

export interface AgentHandle {
  readonly agent: Agent
  dispose(): Promise<void>
}

export type AgentEvent =
  | { readonly type: 'agent/created'; readonly agentId: string }
  | {
      readonly type: 'agent/status'
      readonly agentId: string
      readonly status: AgentStatus
    }
  | { readonly type: 'agent/disposed'; readonly agentId: string }

export interface AgentFactory {
  readonly events: EventBus<AgentEvent>
  createAgent(options: CreateAgentOptions): Promise<Agent>
  disposeAgent(agent: Agent): Promise<void>
}

export class AgentRegistry {
  readonly events = new EventBus<AgentEvent>()

  private readonly agents = new Map<string, Agent>()

  constructor(private readonly factory: AgentFactory) {
    factory.events.on((event) => this.events.emit(event))
  }

  async create(options: CreateAgentOptions): Promise<AgentHandle> {
    if (this.agents.has(options.sessionId)) {
      throw new Error(`Agent already exists: ${options.sessionId}`)
    }

    const agent = await this.factory.createAgent(options)
    this.agents.set(agent.id, agent)
    this.events.emit({ type: 'agent/created', agentId: agent.id })

    return {
      agent,
      dispose: async () => this.dispose(agent.id),
    }
  }

  get(id: string): Agent | undefined {
    return this.agents.get(id)
  }

  list(): Agent[] {
    return [...this.agents.values()]
  }

  turnBoundaryOf(session: Session): TurnBoundaryProjection {
    return projectTurnBoundary(session.snapshot())
  }

  async dispose(id: string): Promise<void> {
    const agent = this.agents.get(id)
    if (!agent) return

    agent.cancel('disposed')
    await agent.whenIdle()

    try {
      await this.factory.disposeAgent(agent)
    } finally {
      await agent.scope.dispose()
      this.agents.delete(id)
      this.events.emit({ type: 'agent/disposed', agentId: id })
    }
  }
}
