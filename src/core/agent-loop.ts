import type { SessionStore } from "../session/index.js";
import { EventBus, createId } from "../utils/index.js";
import type {
  Agent,
  AgentEvent,
  AgentStatus,
  CreateAgentOptions,
} from "./runtime-types.js";

export type Responder = (content: string) => string | Promise<string>;

const defaultResponder: Responder = (content) => `echo: ${content}`;

class LocalAgent implements Agent {
  private statusValue: AgentStatus = "idle";
  private tail: Promise<void> = Promise.resolve();
  private pendingTurns = 0;
  private nextTurn = 1;
  private cancelled = false;

  constructor(
    readonly id: string,
    readonly session: ReturnType<SessionStore["create"]>,
    private readonly responder: Responder,
    private readonly onStatus: (status: AgentStatus) => void,
  ) {}

  get status(): AgentStatus {
    return this.statusValue;
  }

  followup(content: string): Promise<void> {
    if (this.cancelled) {
      return Promise.reject(new Error(`Agent is cancelled: ${this.id}`));
    }

    const turn = this.nextTurn++;
    this.session.append({
      type: "user/message",
      message: {
        id: createId("message"),
        role: "user",
        content,
        createdAt: Date.now(),
      },
    });

    this.pendingTurns += 1;
    this.setStatus("running");

    const run = this.tail.then(() => this.runTurn(turn, content));
    this.tail = run.then(
      () => this.finishTurn(),
      () => this.finishTurn(),
    );
    return run;
  }

  async whenIdle(): Promise<void> {
    await this.tail;
  }

  cancel(_reason = "user"): void {
    this.cancelled = true;
    this.setStatus("idle");
  }

  private async runTurn(turn: number, content: string): Promise<void> {
    if (this.cancelled) return;

    const step = 1;
    this.session.append({ type: "turn/start", turn });
    this.session.append({ type: "step/start", turn, step });

    const response = await this.responder(content);

    this.session.append({
      type: "assistant/message",
      message: {
        id: createId("message"),
        role: "assistant",
        content: response,
        createdAt: Date.now(),
      },
    });
    this.session.append({ type: "step/end", turn, step });
    this.session.append({ type: "turn/end", turn });
  }

  private finishTurn(): void {
    this.pendingTurns -= 1;
    if (this.pendingTurns === 0) this.setStatus("idle");
  }

  private setStatus(status: AgentStatus): void {
    if (this.statusValue === status) return;
    this.statusValue = status;
    this.onStatus(status);
  }
}

export class AgentLoop {
  readonly events = new EventBus<AgentEvent>();

  constructor(
    private readonly sessions: SessionStore,
    private readonly responder: Responder = defaultResponder,
  ) {}

  async createAgent(options: CreateAgentOptions): Promise<Agent> {
    const session =
      this.sessions.get(options.sessionId) ?? this.sessions.create(options.sessionId);

    return new LocalAgent(
      options.sessionId,
      session,
      this.responder,
      (status) => {
        this.events.emit({
          type: "agent/status",
          agentId: options.sessionId,
          status,
        });
      },
    );
  }
}
