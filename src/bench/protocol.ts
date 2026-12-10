import type { Session } from '../core/session/index.js'

const USAGE = 'Usage: harness-agent --baseurl <url> --key <key> prompt <prompt>'

export interface BenchAgentArgs {
  readonly baseUrl: string
  readonly apiKey: string
  readonly prompt: string
}

export interface BenchOutput {
  readonly path: string
  readonly content: string
}

export interface BenchResult {
  readonly answer: string
  readonly outputs: readonly BenchOutput[]
  readonly trace: string
}

export interface TraceRecord {
  readonly seq: number
  readonly turn: number
  readonly time: number
  readonly role: 'system' | 'user' | 'context' | 'assistant' | 'tool'
  readonly content?: string
  readonly name?: string
  readonly arguments?: Readonly<Record<string, unknown>>
  readonly result?: string
  readonly end_time?: number
}

export function parseArgs(argv: readonly string[]): BenchAgentArgs {
  if (argv.length !== 6 || argv[0] !== '--baseurl' || argv[2] !== '--key' || argv[4] !== 'prompt') {
    throw new Error(USAGE)
  }

  const baseUrl = argv[1]?.trim()
  const apiKey = argv[3]?.trim()
  const prompt = argv[5] ?? ''
  if (!baseUrl || !apiKey || prompt.trim().length === 0) {
    throw new Error(USAGE)
  }

  return { baseUrl, apiKey, prompt }
}

export function formatResult(result: BenchResult): string {
  return `<hb_result>\n${JSON.stringify(result, null, 2)}\n</hb_result>`
}

export function buildTrace(session: Session): TraceRecord[] {
  let turn = 1
  const pending = new Map<string, { readonly turn: number; readonly time: number; readonly arguments: Readonly<Record<string, unknown>> }>()
  const records: Omit<TraceRecord, 'seq'>[] = []

  for (const event of session.snapshot()) {
    if (event.type === 'turn/start') {
      turn = event.turn
    } else if (event.type === 'user/message' || event.type === 'assistant/message') {
      records.push({
        turn,
        time: event.time,
        role: event.message.role === 'assistant' ? 'assistant' : 'user',
        content: event.message.content,
      })
    } else if (event.type === 'tool/call') {
      pending.set(event.call.id, {
        turn,
        time: event.time,
        arguments: event.call.arguments,
      })
    } else if (event.type === 'tool/result') {
      const call = pending.get(event.result.callId)
      records.push({
        turn: call?.turn ?? turn,
        time: call?.time ?? event.time,
        role: 'tool',
        name: event.result.name,
        arguments: call?.arguments ?? {},
        result: clip(event.result.content, 60_000),
        end_time: event.time,
      })
    }
  }

  return records.map((record, seq) => ({ seq, ...record }))
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}…` : text
}
