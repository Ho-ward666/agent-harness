export interface ToolActivity {
  readonly phase: 'call' | 'result'
  readonly name: string
  readonly detail: string
  readonly failed?: boolean
}

export function describeToolCall(name: string, args: Readonly<Record<string, unknown>>): string {
  const entries = Object.entries(args)
  if (entries.length === 0) return `${name} 无参数`
  return entries
    .map(([key, value]) => `${key}=${oneLine(JSON.stringify(value))}`)
    .join(' ')
}

export function describeToolResult(name: string, content: string, isError: boolean): string {
  if (isError) return `失败：${clip(oneLine(content), 160)}`

  try {
    const payload = JSON.parse(content) as Record<string, unknown>
    if (name === 'web_search') {
      const results = Array.isArray(payload.results) ? payload.results : []
      const backends = Array.isArray(payload.backends) ? payload.backends : []
      const status = backends.flatMap((backend) => {
        const item = backend as { name?: unknown; status?: unknown }
        return typeof item.name === 'string'
          ? [`${item.name} ${item.status === 'ok' ? '✓' : '✗'}`]
          : []
      })
      return `${results.length} 条结果${status.length > 0 ? ` · ${status.join('，')}` : ''}`
        + (payload.cached === true ? ' · 缓存' : '')
    }
    if (name === 'web_fetch') {
      const title = typeof payload.title === 'string' ? payload.title : String(payload.url ?? '')
      const length = typeof payload.text === 'string' ? payload.text.length : 0
      return `${title} · ${length} 字符`
    }
  } catch {
    // Non-JSON tool results fall through to the raw preview.
  }

  return clip(oneLine(content), 160)
}

export function formatToolActivity(activity: ToolActivity): string {
  const marker = activity.phase === 'call' ? '→' : activity.failed ? '✗' : '←'
  return `${marker} ${activity.name} · ${activity.detail}`
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}
