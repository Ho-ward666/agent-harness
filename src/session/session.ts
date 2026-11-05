import type {
  Message,
  SessionEvent,
  SessionEventInput,
  SessionEventListener,
  SessionId,
} from "./types.js";

export class Session {
  readonly createdAt = Date.now();

  private readonly events: SessionEvent[] = [];
  private readonly listeners = new Set<SessionEventListener>();

  constructor(readonly id: SessionId) {}

  append(input: SessionEventInput): SessionEvent {
    const event = {
      ...input,
      seq: this.events.length,
      time: Date.now(),
    } as SessionEvent;

    this.events.push(event);
    for (const listener of this.listeners) listener(event);
    return event;
  }

  snapshot(): readonly SessionEvent[] {
    return [...this.events];
  }

  subscribe(listener: SessionEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  messages(): readonly Message[] {
    return this.events.flatMap((event) =>
      event.type === "user/message" || event.type === "assistant/message"
        ? [event.message]
        : [],
    );
  }
}
