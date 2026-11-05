import { ScopedRegistry, type Scope } from '../scope/index.js'

export interface PromptContext {
  readonly agentId: string
  readonly provider?: string
  readonly model?: string
}

export interface PromptSection {
  readonly name: string
  readonly order?: number
  readonly text: string | ((context: PromptContext) => string)
  readonly interpolate?: boolean
}

export interface PromptVariable {
  readonly name: string
  readonly value: string | ((context: PromptContext) => string)
}

interface StoredSection extends PromptSection {
  readonly order: number
}

export class SystemPrompt {
  private readonly sections = new ScopedRegistry<StoredSection>()
  private readonly variables = new ScopedRegistry<PromptVariable>()

  section(section: PromptSection, scope?: Scope): () => void {
    return this.sections.register(
      section.name,
      { ...section, order: section.order ?? 1_000 },
      scope,
    )
  }

  variable(variable: PromptVariable, scope?: Scope): () => void {
    return this.variables.register(variable.name, variable, scope)
  }

  render(context: PromptContext, scope?: Scope): string {
    const variables = new Map<string, string>()
    variables.set('agent_id', context.agentId)
    if (context.provider) variables.set('provider', context.provider)
    if (context.model) variables.set('model', context.model)

    for (const variable of this.variables.entries(scope).values()) {
      variables.set(
        variable.name,
        typeof variable.value === 'function' ? variable.value(context) : variable.value,
      )
    }

    return [...this.sections.entries(scope).values()]
      .sort((left, right) =>
        left.order - right.order || left.name.localeCompare(right.name))
      .map((section) => {
        const text = typeof section.text === 'function' ? section.text(context) : section.text
        return section.interpolate === false ? text : interpolate(text, variables)
      })
      .filter((text) => text.trim().length > 0)
      .join('\n\n')
  }
}

function interpolate(text: string, variables: ReadonlyMap<string, string>): string {
  return text.replace(/\{\{\s*([a-z][a-z0-9_]*)\s*\}\}/g, (_, name: string) => {
    const value = variables.get(name)
    if (value === undefined) {
      throw new Error(`Unknown prompt variable: ${name}`)
    }
    return value
  })
}
