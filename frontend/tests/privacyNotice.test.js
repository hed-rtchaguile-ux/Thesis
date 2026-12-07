import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const frontendPrivacyNotice = JSON.parse(readFileSync(new URL('../privacy-notice-version.json', import.meta.url), 'utf8'))
const rootPrivacyNotice = JSON.parse(readFileSync(new URL('../../privacy-notice-version.json', import.meta.url), 'utf8'))

test('frontend privacy notice version matches the shared root version', () => {
  assert.equal(frontendPrivacyNotice.version, rootPrivacyNotice.version)
})
