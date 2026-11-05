import { EventBus } from "../utils/index.js";
import type { Session } from "../session/index.js";
import { projectTurnBoundary } from "./projection.js";
import type { TurnBoundaryProjection } from "./projection.js";
import type {
  Agent,
  AgentEvent,
  AgentHandle,
  CreateAgentOptions,
} from "./runtime-types.js";

export interface AgentFactory {
  readonly events: EventBus<AgentEvent>;
  createAgent(options: CreateAgentOptions): Promise<Agent>;
}

export class AgentRegistry {
  readonly events = new EventBus<AgentEvent>();

  private readonly agents = new Map<string, Agent>();

  constructor(private readonly factory: AgentFactory) {
    factory.events.on((event) => this.events.emit(event));
  }

  async create(options: CreateAgentOptions): Promise<AgentHandle> {
    if (this.agents.has(options.sessionId)) {
      throw new Error(`Agent already exists: ${options.sessionId}`);
    }

    const agent = await this.factory.createAgent(options);
    this.agents.set(agent.id, agent);
    this.events.emit({ type: "agent/created", agentId: agent.id });

    return {
      agent,
      dispose: async () => this.dispose(agent.id),
    };
  }

  get(id: string): Agent | undefined {
    return this.agents.get(id);
  }

  list(): Agent[] {
    return [...this.agents.values()];
  }

  turnBoundaryOf(session: Session): TurnBoundaryProjection {
    return projectTurnBoundary(session.snapshot());
  }

  async dispose(id: string): Promise<void> {
    const agent = this.agents.get(id);
    if (!agent) return;

    agent.cancel("disposed");
    await agent.whenIdle();
    this.agents.delete(id);
    this.events.emit({ type: "agent/disposed", agentId: id });
  }
}
