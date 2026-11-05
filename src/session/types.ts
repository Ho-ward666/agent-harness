export type SessionId = string;

export interface Message {
  readonly id: string;
  readonly role: "user" | "assistant" | "system" | "tool";
  readonly content: string;
  readonly createdAt: number;
}

export type SessionEventInput =
  | { readonly type: "turn/start"; readonly turn: number }
  | { readonly type: "turn/end"; readonly turn: number }
  | { readonly type: "step/start"; readonly turn: number; readonly step: number }
  | { readonly type: "step/end"; readonly turn: number; readonly step: number }
  | { readonly type: "user/message"; readonly message: Message }
  | { readonly type: "assistant/message"; readonly message: Message };

export type SessionEvent = SessionEventInput & {
  readonly seq: number;
  readonly time: number;
};

export type SessionEventListener = (event: SessionEvent) => void;
