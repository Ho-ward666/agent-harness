import { createHash } from 'node:crypto'

export function normalizeTitle(title: string): string {
  return title
    .normalize('NFKC')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function titleKey(title: string): string {
  return normalizeTitle(title)
    .toLowerCase()
    .replace(/[\p{P}\p{S}\s]/gu, '')
}

export function normalizeContent(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function contentFingerprint(text: string): string {
  const normalized = normalizeContent(text).toLowerCase().replace(/\s+/g, ' ')
  return createHash('sha256').update(normalized).digest('hex').slice(0, 32)
}

/**
 * Token overlap that works for both English words and CJK bigrams.
 */
export function similarity(left: string, right: string): number {
  const a = tokens(left)
  const b = tokens(right)
  if (a.size === 0 || b.size === 0) return 0

  let shared = 0
  for (const token of a) {
    if (b.has(token)) shared += 1
  }
  return shared / (a.size + b.size - shared)
}

function tokens(text: string): Set<string> {
  const normalized = textKey(text)
  const result = new Set<string>()
  const latin = normalized.match(/[a-z0-9]+/g) ?? []
  for (const word of latin) result.add(word)

  for (const run of normalized.match(/[\u3400-\u9fff]+/g) ?? []) {
    if (run.length === 1) result.add(run)
    for (let index = 0; index < run.length - 1; index += 1) {
      result.add(run.slice(index, index + 2))
    }
  }
  return result
}

function textKey(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{P}\p{S}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
