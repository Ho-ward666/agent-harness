import { createId } from "../utils/index.js";
import { Session } from "./session.js";
import type { SessionId } from "./types.js";

export class SessionStore {
  private readonly sessions = new Map<SessionId, Session>();

  create(id: SessionId = createId("session")): Session {
    if (this.sessions.has(id)) {
      throw new Error(`Session already exists: ${id}`);
    }

    const session = new Session(id);
    this.sessions.set(id, session);
    return session;
  }

  get(id: SessionId): Session | undefined {
    return this.sessions.get(id);
  }

  list(): Session[] {
    return [...this.sessions.values()];
  }

  delete(id: SessionId): boolean {
    return this.sessions.delete(id);
  }
}
