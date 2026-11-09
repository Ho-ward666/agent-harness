import type { SessionId } from "../core/session/index.js";

export type QuestionId = string;

export interface QuestionRequest {
  readonly sessionId: SessionId;
  readonly prompt: string;
  readonly choices?: readonly string[];
}

export interface PendingQuestion extends QuestionRequest {
  readonly id: QuestionId;
  readonly createdAt: number;
}
