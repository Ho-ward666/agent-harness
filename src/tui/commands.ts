import type { NewsField } from '../plugin/news-source/index.js'

export type TuiCommand =
  | { readonly kind: 'help' }
  | { readonly kind: 'cover' }
  | { readonly kind: 'home' }
  | { readonly kind: 'model'; readonly name?: string }
  | { readonly kind: 'quit' }
  | { readonly kind: 'sources' }
  | { readonly kind: 'news'; readonly sinceHours?: number; readonly topic?: string }
  | { readonly kind: 'brief'; readonly field?: NewsField }
  | { readonly kind: 'open'; readonly index?: number }
  | { readonly kind: 'refresh'; readonly target?: string }
  | { readonly kind: 'cancel' }
  | { readonly kind: 'ask'; readonly text: string }
  | { readonly kind: 'unknown'; readonly name: string }

const FIELDS = new Set<NewsField>(['ai', 'tech', 'finance'])

export function parseCommand(line: string): TuiCommand {
  const text = line.trim()
  if (!text.startsWith('/')) return { kind: 'ask', text }

  const [name = '', ...args] = text.split(/\s+/)
  const first = args[0]

  switch (name) {
    case '/help':
      return { kind: 'help' }
    case '/cover':
      return { kind: 'cover' }
    case '/home':
      return { kind: 'home' }
    case '/model':
      return { kind: 'model', ...(first ? { name: first } : {}) }
    case '/quit':
      return { kind: 'quit' }
    case '/sources':
      return { kind: 'sources' }
    case '/news':
      return {
        kind: 'news',
        ...(parseSince(args) ? { sinceHours: parseSince(args) } : {}),
        ...(flagValue(args, '--topic') ? { topic: flagValue(args, '--topic') } : {}),
      }
    case '/brief':
      return { kind: 'brief', ...(isField(first) ? { field: first } : {}) }
    case '/open': {
      const index = Number(first)
      return {
        kind: 'open',
        ...(Number.isInteger(index) && index > 0 ? { index: index - 1 } : {}),
      }
    }
    case '/refresh':
      return { kind: 'refresh', ...(first ? { target: first } : {}) }
    case '/cancel':
      return { kind: 'cancel' }
    default:
      return { kind: 'unknown', name }
  }
}

function isField(value: string | undefined): value is NewsField {
  return value !== undefined && FIELDS.has(value as NewsField)
}

function flagValue(args: readonly string[], flag: string): string | undefined {
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : undefined
}

function parseSince(args: readonly string[]): number | undefined {
  const value = flagValue(args, '--since')
  const match = value ? /^(\d+(?:\.\d+)?)([hd])$/.exec(value) : null
  if (!match) return undefined
  return Number(match[1]) * (match[2] === 'd' ? 24 : 1)
}
