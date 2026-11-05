import type { SessionEvent } from "../session/index.js";

export interface TurnBoundaryProjection {
  readonly openTurnStartSeq: number | null;
  readonly lastStepStartSeq: number | null;
  readonly lastStepBoundary: {
    readonly kind: "start" | "end";
    readonly seq: number;
  } | null;
  readonly lastTurn: number;
}

export const initialTurnBoundary: TurnBoundaryProjection = {
  openTurnStartSeq: null,
  lastStepStartSeq: null,
  lastStepBoundary: null,
  lastTurn: 0,
};

export function projectTurnBoundary(
  events: readonly SessionEvent[],
): TurnBoundaryProjection {
  return events.reduce<TurnBoundaryProjection>((state, event) => {
    switch (event.type) {
      case "turn/start":
        return {
          ...state,
          openTurnStartSeq: event.seq,
          lastTurn: event.turn,
        };
      case "turn/end":
        return { ...state, openTurnStartSeq: null };
      case "step/start":
        return {
          ...state,
          lastStepStartSeq: event.seq,
          lastStepBoundary: { kind: "start", seq: event.seq },
        };
      case "step/end":
        return {
          ...state,
          lastStepBoundary: { kind: "end", seq: event.seq },
        };
      default:
        return state;
    }
  }, initialTurnBoundary);
}
