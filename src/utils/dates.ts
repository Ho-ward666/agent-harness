const RFC822_PATTERN = /^\w{3},\s+\d{1,2}\s+\w{3}\s+\d{4}\s+\d{2}:\d{2}(:\d{2})?\s+([+-]\d{4}|[A-Z]{2,5})$/

/**
 * Parse a feed or page timestamp. Returns epoch milliseconds, or undefined
 * when the value is missing or unparseable. Callers must not invent a date.
 */
export function parseDate(value: string | undefined): number | undefined {
  const text = value?.trim()
  if (!text) return undefined

  if (RFC822_PATTERN.test(text) || /^\d{4}-\d{2}-\d{2}([T ]|$)/.test(text)) {
    return normalizeTimestamp(text)
  }

  const parsed = Date.parse(text)
  return Number.isFinite(parsed) ? parsed : undefined
}

function normalizeTimestamp(text: string): number | undefined {
  const parsed = Date.parse(text)
  if (!Number.isFinite(parsed)) return undefined

  const year = new Date(parsed).getUTCFullYear()
  // Guard against garbled feeds that collapse every item onto epoch zero.
  return year >= 1990 && year <= 2100 ? parsed : undefined
}
