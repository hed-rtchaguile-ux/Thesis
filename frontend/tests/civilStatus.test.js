import assert from 'node:assert/strict'
import test from 'node:test'
import { getCivilStatusOptions, isValidCivilStatus } from '../src/civilStatus.js'

test('Filipino applicants only get the permitted domestic civil-status choices', () => {
  assert.deepEqual(getCivilStatusOptions('Filipino'), ['Single', 'Widowed', 'Annulled'])
  assert.deepEqual(getCivilStatusOptions('Naturalized Filipino'), ['Single', 'Widowed', 'Annulled'])
  assert.deepEqual(getCivilStatusOptions('Dual Citizen'), ['Single', 'Widowed', 'Annulled'])
  assert.equal(isValidCivilStatus('Separated', 'Filipino'), false)
  assert.equal(isValidCivilStatus('Divorced', 'Filipino'), false)
  assert.equal(isValidCivilStatus('Divorced', 'Naturalized Filipino'), false)
  assert.equal(isValidCivilStatus('Divorced', 'Dual Citizen'), false)
})

test('foreign applicants may select Divorced in addition to the base choices', () => {
  assert.deepEqual(getCivilStatusOptions('American'), ['Single', 'Widowed', 'Annulled', 'Divorced'])
  assert.equal(isValidCivilStatus('Divorced', 'American'), true)
  assert.equal(isValidCivilStatus('Separated', 'American'), false)
})

test('Divorced is hidden until foreign citizenship is selected', () => {
  assert.equal(getCivilStatusOptions('').includes('Divorced'), false)
})
