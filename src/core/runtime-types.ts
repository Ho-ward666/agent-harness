import type { Session } from "../session/index.js";

export type AgentStatus = "idle" | "running";

export interface AgentOptions {
  readonly provider: string;
  readonly model: string;
}

export interface Agent {
  readonly id: string;
  readonly session: Session;
  readonly status: AgentStatus;

  followup(content: string): Promise<void>;
  whenIdle(): Promise<void>;
  cancel(reason?: string): void;
}

export interface CreateAgentOptions {
  readonly sessionId: string;
  readonly agentOptions?: AgentOptions;
}

export interface AgentHandle {
  readonly agent: Agent;
  dispose(): Promise<void>;
}

export type AgentEvent =
  | {
      readonly type: "agent/created";
      readonly agentId: string;
    }
  | {
      readonly type: "agent/status";
      readonly agentId: string;
      readonly status: AgentStatus;
    }
  | {
      readonly type: "agent/disposed";
      readonly agentId: string;
    };
