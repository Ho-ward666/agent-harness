import assert from "node:assert/strict";
import test from "node:test";
import { AgentLoop } from "../src/core/agent-loop.js";
import { AgentRegistry } from "../src/core/agent-registry.js";
import { projectTurnBoundary } from "../src/core/projection.js";
import { SessionStore } from "../src/session/store.js";
import { TypertRegistry } from "../src/typert/registry.js";

test("AgentLoop records a complete turn and updates the projection", async () => {
  const sessions = new SessionStore();
  const agents = new AgentRegistry(new AgentLoop(sessions));
  const handle = await agents.create({ sessionId: "session-1" });

  await handle.agent.followup("hello");

  assert.deepEqual(
    handle.agent.session.snapshot().map((event) => event.type),
    [
      "user/message",
      "turn/start",
      "step/start",
      "assistant/message",
      "step/end",
      "turn/end",
    ],
  );

  const boundary = agents.turnBoundaryOf(handle.agent.session);
  assert.equal(boundary.openTurnStartSeq, null);
  assert.equal(boundary.lastTurn, 1);
  assert.equal(boundary.lastStepStartSeq, 2);
  assert.deepEqual(boundary.lastStepBoundary, { kind: "end", seq: 4 });

  await handle.dispose();
  assert.equal(agents.get("session-1"), undefined);
});

test("projection accepts an empty log", () => {
  assert.deepEqual(projectTurnBoundary([]), {
    openTurnStartSeq: null,
    lastStepStartSeq: null,
    lastStepBoundary: null,
    lastTurn: 0,
  });
});

test("TypertRegistry resolves registered schemas and supports removal", () => {
  const registry = new TypertRegistry();
  const dispose = registry.register("demo.schema", { type: "object" });

  assert.deepEqual(registry.resolve("demo.schema"), { type: "object" });
  dispose();
  assert.equal(registry.get("demo.schema"), undefined);
});
