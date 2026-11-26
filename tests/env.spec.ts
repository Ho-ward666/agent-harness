import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadDotEnv } from '../src/utils/env.js'

test('loadDotEnv reads files and keeps existing process variables', () => {
  const dir = mkdtempSync(join(tmpdir(), 'news-env-'))
  const file = join(dir, '.env')
  writeFileSync(file, 'NEWS_TEST_FROM_FILE=file\nNEWS_TEST_KEEP=file\n')

  process.env.NEWS_TEST_KEEP = 'process'
  try {
    loadDotEnv(file)
    assert.equal(process.env.NEWS_TEST_FROM_FILE, 'file')
    assert.equal(process.env.NEWS_TEST_KEEP, 'process')
  } finally {
    delete process.env.NEWS_TEST_FROM_FILE
    delete process.env.NEWS_TEST_KEEP
  }
})
