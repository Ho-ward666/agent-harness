/**
 * Scoped registration and lifecycle primitive.
 *
 * A scope owns every registration made through it. Child scopes inherit
 * ancestor contributions, while registrations in a child shadow the same name
 * in its ancestors.
 */

export class Scope {
  private readonly disposers = new Set<() => void | Promise<void>>()
  private disposed = false

  constructor(readonly parent?: Scope) {}

  get isDisposed(): boolean {
    return this.disposed
  }

  chain(): Scope[] {
    const scopes: Scope[] = []
    for (let current: Scope | undefined = this; current; current = current.parent) {
      scopes.push(current)
    }
    return scopes
  }

  track(dispose: () => void | Promise<void>): () => void {
    if (this.disposed) {
      throw new Error('Scope is already disposed')
    }

    let active = true
    const release = () => {
      if (!active) return
      active = false
      this.disposers.delete(release)
      return dispose()
    }

    this.disposers.add(release)
    return release
  }

  async dispose(): Promise<void> {
    if (this.disposed) return
    this.disposed = true

    const errors: unknown[] = []
    const disposers = [...this.disposers].reverse()
    this.disposers.clear()

    for (const dispose of disposers) {
      try {
        await dispose()
      } catch (error) {
        errors.push(error)
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, 'Scope disposal failed')
    }
  }
}

export class ScopedRegistry<T> {
  private readonly global = new Map<string, T>()
  private readonly scoped = new Map<object, Map<string, T>>()

  register(name: string, value: T, scope?: Scope): () => void {
    const target = scope ? this.scopeLayer(scope) : this.global
    if (target.has(name)) {
      throw new Error(`"${name}" is already registered${scope ? ' in this scope' : ''}`)
    }

    target.set(name, value)
    const undo = () => {
      if (target.get(name) !== value) return
      target.delete(name)
      if (scope && target.size === 0) this.scoped.delete(scope)
    }

    return scope ? scope.track(undo) : undo
  }

  get(name: string, scope?: Scope): T | undefined {
    if (scope) {
      for (const current of scope.chain()) {
        const value = this.scoped.get(current)?.get(name)
        if (value !== undefined) return value
      }
    }
    return this.global.get(name)
  }

  entries(scope?: Scope): Map<string, T> {
    const merged = new Map(this.global)
    if (!scope) return merged

    for (const current of scope.chain().reverse()) {
      const layer = this.scoped.get(current)
      if (!layer) continue
      for (const [name, value] of layer) merged.set(name, value)
    }
    return merged
  }

  private scopeLayer(scope: Scope): Map<string, T> {
    const existing = this.scoped.get(scope)
    if (existing) return existing

    const layer = new Map<string, T>()
    this.scoped.set(scope, layer)
    return layer
  }
}
