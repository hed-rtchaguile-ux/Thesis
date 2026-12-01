import assert from 'node:assert/strict'
import test from 'node:test'
import { getAgeFromDateParts, getParentalRequirement } from '../src/parentalRequirements.js'

const today = new Date(2026, 10, 30)

test('calculates age consistently on and around birthdays', () => {
  assert.equal(getAgeFromDateParts(30, 11, 2008, today), 18)
  assert.equal(getAgeFromDateParts(30, 11, 2006, today), 20)
  assert.equal(getAgeFromDateParts(1, 12, 2006, today), 19)
  assert.equal(getAgeFromDateParts(29, 11, 2006, today), 20)
})

test('applies consent and advice requirements at the selected age boundaries', () => {
  assert.equal(getParentalRequirement(17), null)
  assert.equal(getParentalRequirement(18), 'consent')
  assert.equal(getParentalRequirement(20), 'consent')
  assert.equal(getParentalRequirement(21), 'advice')
  assert.equal(getParentalRequirement(24), 'advice')
  assert.equal(getParentalRequirement(25), null)
})

test('rejects invalid and future dates of birth', () => {
  assert.equal(getAgeFromDateParts(31, 2, 2006, today), null)
  assert.equal(getAgeFromDateParts(1, 12, 2026, today), null)
})
