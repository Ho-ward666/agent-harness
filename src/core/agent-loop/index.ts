import { EventBus, createId } from '../../utils/index.js'
import type {
  Agent,
  AgentEvent,
  AgentFactory,
  AgentOptions,
  AgentStatus,
  CreateAgentOptions,
} from '../agent/index.js'
import type { Scope } from '../scope/index.js'
import { Scope as AgentScope } from '../scope/index.js'
import type {
  Message,
  Session,
  SessionStore,
  SessionToolCall,
} from '../session/index.js'
import { EchoLlmAdapter } from '../llm/index.js'
import type { LlmAdapter, LlmToolCall } from '../llm/index.js'
import type { SystemPrompt } from '../system-prompt/index.js'
import type { ToolCall, ToolRegistry, ToolResult } from '../tools/index.js'

export interface AgentLoopOptions {
  readonly llm?: LlmAdapter
  readonly systemPrompt: SystemPrompt
  readonly tools: ToolRegistry
  readonly maxSteps?: number
  /** Total tool calls allowed in one turn; 0 or undefined means unlimited. */
  readonly maxToolCalls?: number
  /** When the step or tool budget runs out, ask the model for a final answer without tools. */
  readonly finalizeOnBudget?: boolean
  /** Replaces the default instruction used by `finalizeOnBudget`. */
  readonly finalizeInstruction?: string
  /** Wall-clock limit for one turn; 0 or undefined disables it. */
  readonly maxTurnMs?: number
}

interface Input {
  readonly content: string
}

class LocalAgent implements Agent {
  private statusValue: AgentStatus = 'idle'
  private tail: Promise<void> = Promise.resolve()
  private pending = 0
  private nextTurn = 1
  private readonly stepQueue: Input[] = []
  private controller: AbortController | undefined
  private cancelled = false

  constructor(
    readonly id: string,
    readonly session: Session,
    readonly scope: Scope,
    private readonly options: AgentOptions,
    private readonly llm: LlmAdapter,
    private readonly systemPrompt: SystemPrompt,
    private readonly tools: ToolRegistry,
    private readonly maxSteps: number,
    private readonly maxToolCalls: number | undefined,
    private readonly finalizeOnBudget: boolean,
    private readonly finalizeInstruction: string | undefined,
    private readonly maxTurnMs: number,
    private readonly onStatus: (status: AgentStatus) => void,
  ) {}

  get status(): AgentStatus {
    return this.statusValue
  }

  followup(content: string): Promise<void> {
    if (this.cancelled) {
      return Promise.reject(new Error(`Agent is cancelled: ${this.id}`))
    }

    const turn = this.nextTurn
    this.nextTurn += 1
    this.pending += 1
    this.setStatus('running')

    const run = this.tail.then(() => this.runTurn(turn, { content }))
    this.tail = run.then(
      () => undefined,
      () => undefined,
    )

    return run.finally(() => {
      this.pending -= 1
      if (this.pending === 0 && this.stepQueue.length === 0) {
        this.setStatus('idle')
      }
    })
  }

  steer(content: string): Promise<void> {
    if (this.statusValue === 'idle') return this.followup(content)
    this.stepQueue.push({ content })
    return this.whenIdle()
  }

  inject(content: string): void {
    if (this.cancelled) return
    this.stepQueue.push({ content })
  }

  async whenIdle(): Promise<void> {
    let observed: Promise<void>
    do {
      observed = this.tail
      await observed
    } while (observed !== this.tail)
  }

  cancel(_reason = 'user'): void {
    this.cancelled = true
    this.stepQueue.length = 0
    this.controller?.abort()
    this.setStatus('idle')
  }

  private async runTurn(turn: number, initial: Input): Promise<void> {
    if (this.cancelled) return

    const controller = new AbortController()
    this.controller = controller
    let openStep = false
    let reason: string | undefined
    let step = 1
    let toolCalls = 0
    let timedOut = false
    const deadline = this.maxTurnMs > 0
      ? setTimeout(() => {
        timedOut = true
        controller.abort()
      }, this.maxTurnMs)
      : undefined

    this.session.append({ type: 'turn/start', turn })

    try {
      try {
        this.syncSystemPrompt()
        this.appendUser(initial.content)

        while (step <= this.maxSteps && !controller.signal.aborted) {
          for (const input of this.stepQueue.splice(0)) {
            this.appendUser(input.content)
          }

          this.session.append({ type: 'step/start', turn, step })
          openStep = true

          const response = await this.llm.complete({
            agentId: this.id,
            step,
            ...(this.options.provider ? { provider: this.options.provider } : {}),
            ...(this.options.model ? { model: this.options.model } : {}),
            system: this.systemPrompt.render(this.promptContext(), this.scope),
            messages: this.session.deriveMessages(),
            tools: this.tools.schemas(this.scope),
            toolResults: [],
            signal: controller.signal,
          })

          if (response.text?.trim()) {
            this.appendMessage('assistant', response.text)
          }

          const calls = (response.toolCalls ?? []).map<SessionToolCall>((call: LlmToolCall) => ({
            id: call.id ?? createId('tool'),
            name: call.name,
            arguments: call.arguments,
          }))

          if (calls.length === 0) {
            this.session.append({ type: 'step/end', turn, step })
            openStep = false
            break
          }

          if (this.maxToolCalls !== undefined && toolCalls + calls.length > this.maxToolCalls) {
            this.session.append({ type: 'step/end', turn, step })
            openStep = false
            reason = 'tool-budget'
            break
          }
          toolCalls += calls.length

          for (const call of calls) {
            this.session.append({ type: 'tool/call', call })
          }

          const toolResults: ToolResult[] = await this.tools.executeBatch(
            calls.map<ToolCall>((call) => ({
              id: call.id,
              name: call.name,
              arguments: call.arguments,
            })),
            { scope: this.scope, signal: controller.signal },
          )

          for (const result of toolResults) {
            this.session.append({ type: 'tool/result', result })
          }

          this.session.append({ type: 'step/end', turn, step })
          openStep = false
          step += 1
        }
      } catch (error) {
        if (!timedOut) {
          reason ??= error instanceof Error ? error.message : String(error)
          throw error
        }
        reason ??= 'turn-timeout'
      }

      if (timedOut) reason ??= 'turn-timeout'
      else if (reason === undefined && step > this.maxSteps) reason = 'max-steps'
      if (
        this.finalizeOnBudget
        && (reason === 'max-steps' || reason === 'tool-budget' || reason === 'turn-timeout')
        && await this.finalize(
          turn,
          step,
          controller.signal.aborted ? AbortSignal.timeout(30_000) : controller.signal,
          initial.content,
        )
      ) {
        reason = `${reason}-finalized`
      }
    } finally {
      if (deadline) clearTimeout(deadline)
      if (openStep) {
        this.session.append({ type: 'step/end', turn, step: Math.min(step, this.maxSteps) })
      }
      if (controller.signal.aborted) reason ??= 'cancelled'
      this.session.append({ type: 'turn/end', turn, ...(reason ? { reason } : {}) })
      this.controller = undefined
    }
  }

  private async finalize(
    turn: number,
    step: number,
    _signal: AbortSignal,
    question: string,
  ): Promise<boolean> {
    this.session.append({ type: 'step/start', turn, step })
    const evidence = this.session.snapshot()
      .filter((event) => event.type === 'tool/result')
      .map((event) => {
        const result = event.result
        const body = result.content.length > 1500
          ? `${result.content.slice(0, 1500)}…`
          : result.content
        return `- ${result.name}${result.isError ? '（失败）' : ''}: ${body}`
      })
      .join('\n')
    const instruction: Message = {
      id: createId('message'),
      role: 'user',
      content: `原始问题：${question}\n\n`
        + (this.finalizeInstruction
          ?? '检索预算已用尽。以下仅为本轮工具结果的压缩摘要，不要再调用任何工具，'
            + '直接基于这些证据给出最终回答：先给结论，再列来源链接与发布时间；'
            + '证据不足时说明缺口和最接近的线索。')
        + `\n\n${evidence || '（本轮没有可用的工具结果）'}`,
      createdAt: Date.now(),
    }

    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const response = await this.llm.complete({
            agentId: this.id,
            step,
            ...(this.options.provider ? { provider: this.options.provider } : {}),
            ...(this.options.model ? { model: this.options.model } : {}),
            system: this.systemPrompt.render(this.promptContext(), this.scope),
            messages: [instruction],
            tools: [],
            toolResults: [],
            signal: AbortSignal.timeout(25_000),
          })
          if (response.text?.trim()) {
            this.appendMessage('assistant', response.text)
            return true
          }
        } catch {
          // Retry once; a broken keep-alive connection can make the first call hang.
        }
      }

      if (evidence) {
        this.appendMessage('assistant', '未能完成自动归纳。以下是本轮已取得的证据摘要：\n\n'
          + evidence.slice(0, 6_000))
        return true
      }
      return false
    } finally {
      this.session.append({ type: 'step/end', turn, step })
    }
  }

  private syncSystemPrompt(): void {
    const text = this.systemPrompt.render(this.promptContext(), this.scope)
    if (this.session.latestSystemMessage()?.content === text) return
    if (text.trim().length === 0) return
    this.appendMessage('system', text)
  }

  private appendUser(content: string): void {
    this.appendMessage('user', content)
  }

  private appendMessage(role: Message['role'], content: string): void {
    this.session.append({
      type: role === 'assistant'
        ? 'assistant/message'
        : role === 'system'
          ? 'system/message'
          : 'user/message',
      message: {
        id: createId('message'),
        role,
        content,
        createdAt: Date.now(),
      },
    })
  }

  private promptContext() {
    return {
      agentId: this.id,
      ...(this.options.provider ? { provider: this.options.provider } : {}),
      ...(this.options.model ? { model: this.options.model } : {}),
    }
  }

  private setStatus(status: AgentStatus): void {
    if (this.statusValue === status) return
    this.statusValue = status
    this.onStatus(status)
  }
}

export class AgentLoop implements AgentFactory {
  readonly events = new EventBus<AgentEvent>()

  private readonly llm: LlmAdapter
  private readonly systemPrompt: SystemPrompt
  private readonly tools: ToolRegistry
  private readonly maxSteps: number
  private readonly maxToolCalls: number | undefined
  private readonly finalizeOnBudget: boolean
  private readonly finalizeInstruction: string | undefined
  private readonly maxTurnMs: number

  constructor(
    private readonly sessions: SessionStore,
    options: AgentLoopOptions,
  ) {
    this.llm = options.llm ?? new EchoLlmAdapter()
    this.systemPrompt = options.systemPrompt
    this.tools = options.tools
    this.maxSteps = options.maxSteps ?? 8
    this.maxToolCalls = options.maxToolCalls && options.maxToolCalls > 0
      ? options.maxToolCalls
      : undefined
    this.finalizeOnBudget = options.finalizeOnBudget ?? false
    this.finalizeInstruction = options.finalizeInstruction
    this.maxTurnMs = options.maxTurnMs && options.maxTurnMs > 0 ? options.maxTurnMs : 0
  }

  async createAgent(options: CreateAgentOptions): Promise<Agent> {
    const session = this.sessions.get(options.sessionId)
      ?? this.sessions.create(options.sessionId)
    const scope = new AgentScope()

    const agent = new LocalAgent(
      options.sessionId,
      session,
      scope,
      options.agentOptions ?? {},
      this.llm,
      this.systemPrompt,
      this.tools,
      this.maxSteps,
      this.maxToolCalls,
      this.finalizeOnBudget,
      this.finalizeInstruction,
      this.maxTurnMs,
      (status) => {
        this.events.emit({
          type: 'agent/status',
          agentId: options.sessionId,
          status,
        })
      },
    )

    try {
      await options.setup?.(agent)
      return agent
    } catch (error) {
      await scope.dispose()
      throw error
    }
  }

  async disposeAgent(agent: Agent): Promise<void> {
    this.sessions.delete(agent.id)
  }
}
