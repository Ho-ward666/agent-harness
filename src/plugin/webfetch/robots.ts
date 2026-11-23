export interface RobotsRule {
  readonly allow: boolean
  readonly pattern: string
}

export interface RobotsGroup {
  readonly agents: readonly string[]
  readonly rules: readonly RobotsRule[]
  readonly crawlDelayMs?: number
}

/**
 * Minimal robots.txt matcher: longest pattern wins, `Allow` wins ties.
 * Only `*` and `$` wildcards are supported, which covers what news sites use.
 */
export class RobotsRules {
  constructor(private readonly groups: readonly RobotsGroup[]) {}

  static parse(text: string): RobotsRules {
    const groups: RobotsGroup[] = []
    let agents: string[] = []
    let rules: RobotsRule[] = []
    let crawlDelayMs: number | undefined

    const flush = () => {
      if (agents.length === 0) return
      groups.push({ agents, rules, ...(crawlDelayMs === undefined ? {} : { crawlDelayMs }) })
      agents = []
      rules = []
      crawlDelayMs = undefined
    }

    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/#.*/, '').trim()
      const separator = line.indexOf(':')
      if (separator < 0) continue

      const field = line.slice(0, separator).trim().toLowerCase()
      const value = line.slice(separator + 1).trim()

      if (field === 'user-agent') {
        if (rules.length > 0) flush()
        agents.push(value.toLowerCase())
      } else if (field === 'allow' || field === 'disallow') {
        if (!value && field === 'disallow') continue
        rules.push({ allow: field === 'allow', pattern: value })
      } else if (field === 'crawl-delay') {
        const seconds = Number.parseFloat(value)
        if (Number.isFinite(seconds)) crawlDelayMs = Math.round(seconds * 1000)
      }
    }
    flush()

    return new RobotsRules(groups)
  }

  isAllowed(url: URL, userAgent: string): boolean {
    const rules = this.rulesFor(userAgent)
    if (rules.length === 0) return true

    const path = `${url.pathname}${url.search}` || '/'
    let best: { readonly length: number; readonly allow: boolean } | undefined

    for (const rule of rules) {
      if (!matchesPattern(rule.pattern, path)) continue
      const length = rule.pattern.replace(/[$*]/g, '').length
      if (!best || length > best.length || (length === best.length && rule.allow)) {
        best = { length, allow: rule.allow }
      }
    }
    return best?.allow ?? true
  }

  crawlDelayOf(userAgent: string): number | undefined {
    const group = this.groupFor(userAgent)
    return group?.crawlDelayMs
  }

  private rulesFor(userAgent: string): readonly RobotsRule[] {
    return this.groupFor(userAgent)?.rules ?? []
  }

  private groupFor(userAgent: string): RobotsGroup | undefined {
    const agent = userAgent.toLowerCase()
    let fallback: RobotsGroup | undefined

    for (const group of this.groups) {
      for (const token of group.agents) {
        if (token === '*') {
          fallback ??= group
        } else if (token.length > 1 && agent.includes(token)) {
          return group
        }
      }
    }
    return fallback
  }
}

function matchesPattern(pattern: string, path: string): boolean {
  if (!pattern) return false

  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const source = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')

  const expression = new RegExp(anchored ? `^${source}$` : `^${source}`)
  return expression.test(path)
}
