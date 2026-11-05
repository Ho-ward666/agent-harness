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
import type { SystemPrompt } from '../system-prompt/index.js'
import type { ToolCall, ToolRegistry, ToolResult, ToolSchema } from '../tools/index.js'

export interface ModelRequest {
  readonly agentId: string
  readonly step: number
  readonly system: string
  readonly messages: readonly Message[]
  readonly tools: readonly ToolSchema[]
  readonly toolResults: readonly ToolResult[]
  readonly signal: AbortSignal
}

export interface ModelResponse {
  readonly text?: string
  readonly toolCalls?: readonly ToolCallRequest[]
}

export interface ToolCallRequest {
  readonly id?: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export type Responder = (request: ModelRequest) => ModelResponse | Promise<ModelResponse>

export interface AgentLoopOptions {
  readonly responder?: Responder
  readonly systemPrompt: SystemPrompt
  readonly tools: ToolRegistry
  readonly maxSteps?: number
}

interface Input {
  readonly content: string
}

const echoResponder: Responder = (request) => {
  const latest = [...request.messages].reverse().find((message) => message.role === 'user')
  return { text: `echo: ${latest?.content ?? ''}` }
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
    private readonly responder: Responder,
    private readonly systemPrompt: SystemPrompt,
    private readonly tools: ToolRegistry,
    private readonly maxSteps: number,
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

    this.session.append({ type: 'turn/start', turn })

    try {
      this.syncSystemPrompt()
      this.appendUser(initial.content)

      let toolResults: ToolResult[] = []

      while (step <= this.maxSteps && !controller.signal.aborted) {
        for (const input of this.stepQueue.splice(0)) {
          this.appendUser(input.content)
        }

        this.session.append({ type: 'step/start', turn, step })
        openStep = true

        const response = await this.responder({
          agentId: this.id,
          step,
          system: this.systemPrompt.render(this.promptContext(), this.scope),
          messages: this.session.deriveMessages(),
          tools: this.tools.schemas(this.scope),
          toolResults,
          signal: controller.signal,
        })

        if (response.text?.trim()) {
          this.appendMessage('assistant', response.text)
        }

        const calls = (response.toolCalls ?? []).map<SessionToolCall>((call) => ({
          id: call.id ?? createId('tool'),
          name: call.name,
          arguments: call.arguments,
        }))

        if (calls.length === 0) {
          this.session.append({ type: 'step/end', turn, step })
          openStep = false
          break
        }

        for (const call of calls) {
          this.session.append({ type: 'tool/call', call })
        }

        toolResults = await this.tools.executeBatch(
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

      if (step > this.maxSteps) reason = 'max-steps'
    } catch (error) {
      reason ??= error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      if (openStep) {
        this.session.append({ type: 'step/end', turn, step: Math.min(step, this.maxSteps) })
      }
      if (controller.signal.aborted) reason ??= 'cancelled'
      this.session.append({ type: 'turn/end', turn, ...(reason ? { reason } : {}) })
      this.controller = undefined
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

  private readonly responder: Responder
  private readonly systemPrompt: SystemPrompt
  private readonly tools: ToolRegistry
  private readonly maxSteps: number

  constructor(
    private readonly sessions: SessionStore,
    options: AgentLoopOptions,
  ) {
    this.responder = options.responder ?? echoResponder
    this.systemPrompt = options.systemPrompt
    this.tools = options.tools
    this.maxSteps = options.maxSteps ?? 8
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
      this.responder,
      this.systemPrompt,
      this.tools,
      this.maxSteps,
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
