import { type Scope } from '../scope/index.js'
import { ScopedRegistry } from '../scope/index.js'

export type ToolParameterType = 'string' | 'number' | 'boolean' | 'object' | 'array'

export interface ToolParameter {
  readonly type: ToolParameterType
  readonly description?: string
  readonly required?: boolean
}

export interface ToolSchema {
  readonly name: string
  readonly description: string
  readonly parameters: Readonly<Record<string, ToolParameter>>
}

export interface ToolCall {
  readonly id: string
  readonly name: string
  readonly arguments: Readonly<Record<string, unknown>>
}

export interface ToolResult {
  readonly callId: string
  readonly name: string
  readonly content: string
  readonly isError: boolean
}

export interface ToolRunContext {
  readonly scope: Scope
  readonly signal: AbortSignal
}

export interface ToolDefinition<
  Args extends Record<string, unknown> = Record<string, unknown>,
  Value = unknown,
> extends ToolSchema {
  execute(args: Args, context: ToolRunContext): Value | Promise<Value>
}

export function defineTool<
  Args extends Record<string, unknown>,
  Value,
>(definition: ToolDefinition<Args, Value>): ToolDefinition<Args, Value> {
  return definition
}

export class ToolRegistry {
  private readonly definitions = new ScopedRegistry<ToolDefinition>()

  register(definition: ToolDefinition, scope?: Scope): () => void {
    return this.definitions.register(definition.name, definition, scope)
  }

  get(name: string, scope?: Scope): ToolDefinition | undefined {
    return this.definitions.get(name, scope)
  }

  schemas(scope?: Scope): ToolSchema[] {
    return [...this.definitions.entries(scope).values()]
      .map(({ name, description, parameters }) => ({ name, description, parameters }))
      .sort((left, right) => left.name.localeCompare(right.name))
  }

  async execute(call: ToolCall, context: ToolRunContext): Promise<ToolResult> {
    const definition = this.get(call.name, context.scope)
    if (!definition) {
      return failed(call, `Unknown tool: ${call.name}`)
    }

    try {
      validateArguments(definition, call.arguments)
      const value = await definition.execute(call.arguments, context)
      return {
        callId: call.id,
        name: call.name,
        content: typeof value === 'string' ? value : JSON.stringify(value),
        isError: false,
      }
    } catch (error) {
      return failed(call, error instanceof Error ? error.message : String(error))
    }
  }

  async executeBatch(
    calls: readonly ToolCall[],
    context: ToolRunContext,
    concurrency = 4,
  ): Promise<ToolResult[]> {
    const results = new Array<ToolResult>(calls.length)
    let next = 0
    const workerCount = Math.max(1, Math.min(concurrency, calls.length))

    const workers = Array.from({ length: workerCount }, async () => {
      while (true) {
        const index = next
        next += 1
        const call = calls[index]
        if (!call) return
        results[index] = await this.execute(call, context)
      }
    })

    await Promise.all(workers)
    return results
  }
}

function validateArguments(
  definition: ToolDefinition,
  args: Readonly<Record<string, unknown>>,
): void {
  for (const [name, parameter] of Object.entries(definition.parameters)) {
    const value = args[name]
    if (value === undefined) {
      if (parameter.required) throw new Error(`Missing required argument: ${name}`)
      continue
    }
    if (!matchesType(value, parameter.type)) {
      throw new Error(`Argument "${name}" must be ${parameter.type}`)
    }
  }
}

function matchesType(value: unknown, type: ToolParameterType): boolean {
  if (type === 'array') return Array.isArray(value)
  if (type === 'object') return typeof value === 'object' && value !== null && !Array.isArray(value)
  return typeof value === type
}

function failed(call: ToolCall, message: string): ToolResult {
  return {
    callId: call.id,
    name: call.name,
    content: `Error: ${message}`,
    isError: true,
  }
}
