import type { LlmAdapter } from '../../core/llm/index.js'
import { EchoLlmAdapter } from '../../core/llm/index.js'
import { AnthropicLlmAdapter } from './anthropic.js'
import { OpenAiLlmAdapter } from './openai.js'

export type ModelProvider = 'openai' | 'anthropic'

export interface ModelConfig {
  readonly provider: ModelProvider
  readonly apiKey?: string
  readonly model: string
  readonly baseUrl?: string
}

/**
 * Explicit `NEWS_AGENT_PROVIDER` wins. Otherwise an Anthropic gateway is
 * detected from `ANTHROPIC_BASE_URL` / `ANTHROPIC_AUTH_TOKEN`, which keeps
 * Claude Code style configuration working as-is.
 */
export function resolveModelConfig(): ModelConfig {
  const provider = providerOf()
  const apiKey = provider === 'anthropic' ? anthropicKey() : openAiKey()
  const model = provider === 'anthropic'
    ? process.env.NEWS_AGENT_MODEL ?? process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-5'
    : process.env.NEWS_AGENT_MODEL ?? process.env.OPENAI_MODEL ?? 'gpt-4.1-mini'
  const baseUrl = provider === 'anthropic'
    ? process.env.NEWS_AGENT_BASE_URL ?? process.env.ANTHROPIC_BASE_URL
    : process.env.NEWS_AGENT_BASE_URL ?? process.env.OPENAI_BASE_URL

  return {
    provider,
    ...(apiKey ? { apiKey } : {}),
    model,
    ...(baseUrl ? { baseUrl } : {}),
  }
}

export function createNewsLlm(overrides: { readonly model?: string } = {}): LlmAdapter {
  const config = resolveModelConfig()
  if (!config.apiKey) return new EchoLlmAdapter()
  const model = overrides.model ?? config.model

  if (config.provider === 'anthropic') {
    return new AnthropicLlmAdapter({
      apiKey: config.apiKey,
      model,
      ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
    })
  }
  return new OpenAiLlmAdapter({
    apiKey: config.apiKey,
    model,
    ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
  })
}

/**
 * Models offered by `/model`. `NEWS_AGENT_MODELS` is a comma separated list;
 * the configured default is always included and listed first.
 */
export function resolveModelChoices(): string[] {
  const current = resolveModelConfig().model
  const configured = (process.env.NEWS_AGENT_MODELS ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name.length > 0)

  return [...new Set([current, ...configured])]
}

function providerOf(): ModelProvider {
  const explicit = process.env.NEWS_AGENT_PROVIDER
  if (explicit === 'anthropic' || explicit === 'openai') return explicit
  return process.env.ANTHROPIC_AUTH_TOKEN ?? process.env.ANTHROPIC_BASE_URL
    ? 'anthropic'
    : 'openai'
}

function anthropicKey(): string | undefined {
  return process.env.NEWS_AGENT_API_KEY
    ?? process.env.ANTHROPIC_AUTH_TOKEN
    ?? process.env.ANTHROPIC_API_KEY
}

function openAiKey(): string | undefined {
  return process.env.NEWS_AGENT_API_KEY ?? process.env.OPENAI_API_KEY
}
