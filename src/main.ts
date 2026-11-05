import { AgentLoop } from "./core/agent-loop.js";
import { AgentRegistry } from "./core/agent-registry.js";
import { SessionStore } from "./session/store.js";

const sessions = new SessionStore();
const loop = new AgentLoop(sessions);
const agents = new AgentRegistry(loop);

agents.events.on((event) => {
  if (event.type === "agent/status") {
    console.log(`[agent] ${event.agentId}: ${event.status}`);
  }
});

const handle = await agents.create({ sessionId: "demo" });
await handle.agent.followup("你好，Agent Harness");

console.log("\n[session events]");
for (const event of handle.agent.session.snapshot()) {
  console.log(`${event.seq} ${event.type}`);
}

console.log("\n[turn boundary]");
console.log(agents.turnBoundaryOf(handle.agent.session));

await handle.dispose();
