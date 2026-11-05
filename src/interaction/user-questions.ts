import { createId } from "../utils/index.js";
import type { PendingQuestion, QuestionId, QuestionRequest } from "./types.js";

interface PendingQuestionEntry {
  readonly question: PendingQuestion;
  readonly resolve: (answer: string) => void;
}

export class UserQuestionService {
  private readonly pending = new Map<QuestionId, PendingQuestionEntry>();

  ask(request: QuestionRequest): Promise<string> {
    const id = createId("question");
    return new Promise((resolve) => {
      this.pending.set(id, {
        question: { ...request, id, createdAt: Date.now() },
        resolve,
      });
    });
  }

  answer(id: QuestionId, answer: string): boolean {
    const entry = this.pending.get(id);
    if (!entry) return false;

    this.pending.delete(id);
    entry.resolve(answer);
    return true;
  }

  list(): PendingQuestion[] {
    return [...this.pending.values()].map((entry) => entry.question);
  }
}
