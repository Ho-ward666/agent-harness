import type { LlmAdapter } from '../core/llm/index.js'
import type { Session } from '../core/session/index.js'
import { createId } from '../utils/index.js'

const VERIFIER_SYSTEM_PROMPT = `你是严格的答案校验员。根据题目、证据和草稿核对最终答案。
- 严格遵守题目要求的输出格式；要求“只返回”某格式时，只输出该格式本身。
- 只有证据明确否定草稿时才修改事实；证据不足时保留草稿结论。
- 历史截止日期题优先采用与截止日期最接近的旧快照；如果证据里有主页 handle，优先采信带 handle 和日期的检索结果，不要把当前值当作历史值。
- 学历题按教育层次输出：本科在读输出“本科/学士”，不要输出“高中”或年级。
- “最早提出者”题不要把相邻子理论的提出者当作整句提出者。
- 不要解释校验过程，不要输出 Markdown 标题。`

export async function verifyAnswer(
  llm: LlmAdapter,
  session: Session,
  question: string,
  draft: string,
): Promise<string> {
  const evidence = session.snapshot()
    .filter((event) => event.type === 'tool/result')
    .slice(-8)
    .map((event) => {
      const result = event.result
      const body = result.content.length > 1_200
        ? `${result.content.slice(0, 1_200)}…`
        : result.content
      return `[${result.name}${result.isError ? ' 失败' : ''}]\n${body}`
    })
    .join('\n\n')
  if (!evidence) return draft

  const message = {
    id: createId('message'),
    role: 'user' as const,
    content: `题目：\n${question}\n\n证据：\n${evidence}\n\n草稿答案：\n${draft}\n\n`
      + '请只输出核对后的最终答案。',
    createdAt: Date.now(),
  }

  try {
    const response = await llm.complete({
      agentId: 'bench-verifier',
      step: 1,
      system: VERIFIER_SYSTEM_PROMPT,
      messages: [message],
      tools: [],
      toolResults: [],
      signal: AbortSignal.timeout(20_000),
    })
    return response.text?.trim() || draft
  } catch {
    return draft
  }
}
