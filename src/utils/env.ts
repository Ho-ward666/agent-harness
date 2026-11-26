import { existsSync } from 'node:fs'

/**
 * Load `.env` before reading configuration. Existing process variables win,
 * so `NEWS_AGENT_MODEL=... pnpm tui` still overrides the file.
 */
export function loadDotEnv(path = '.env'): void {
  if (!existsSync(path)) return
  try {
    process.loadEnvFile(path)
  } catch {
    // A malformed .env should not stop the CLI from starting.
  }
}
