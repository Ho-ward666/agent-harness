import { AgentLoop } from "./core/agent-loop/index.js";
import { AgentRegistry } from "./core/agent/index.js";
import type { LlmAdapter } from "./core/llm/index.js";
import { SessionStore } from "./core/session/index.js";
import { SystemPrompt } from "./core/system-prompt/index.js";
import { ToolRegistry, defineTool } from "./core/tools/index.js";

const sessions = new SessionStore();
const systemPrompt = new SystemPrompt();
const tools = new ToolRegistry();

systemPrompt.section({
  name: "identity",
  order: 0,
  text: "You are {{agent_id}}, a minimal Agent Harness agent.",
});

const llm: LlmAdapter = {
  complete(request) {
    if (request.step === 1) {
      return {
        toolCalls: [{ name: "sum", arguments: { a: 20, b: 22 } }],
      };
    }

    return {
      text: `工具执行结果：${[...request.messages].reverse().find((message) => message.role === "tool")?.content ?? "无"}`,
    };
  },
};

const loop = new AgentLoop(sessions, { llm, systemPrompt, tools });
const agents = new AgentRegistry(loop);

agents.events.on((event) => {
  if (event.type === "agent/status") {
    console.log(`[agent] ${event.agentId}: ${event.status}`);
  }
});

const handle = await agents.create({
  sessionId: "demo",
  agentOptions: { provider: "local", model: "echo" },
  setup(agent) {
    systemPrompt.section({
      name: "agent/task",
      order: 100,
      text: "当前任务：演示按 Agent 隔离的工具与提示词。",
    }, agent.scope);

    tools.register(defineTool({
      name: "sum",
      description: "Add two numbers.",
      parameters: {
        a: { type: "number", required: true },
        b: { type: "number", required: true },
      },
      execute(args: { a: number; b: number }) {
        return args.a + args.b;
      },
    }), agent.scope);
  },
});

await handle.agent.followup("请计算 20 + 22");

console.log("\n[session events]");
for (const event of handle.agent.session.snapshot()) {
  console.log(`${event.seq} ${event.type}`);
}

console.log("\n[session messages]");
for (const message of handle.agent.session.deriveMessages()) {
  console.log(`${message.role}: ${message.content}`);
}

console.log("\n[turn boundary]");
console.log(agents.turnBoundaryOf(handle.agent.session));

await handle.dispose();
