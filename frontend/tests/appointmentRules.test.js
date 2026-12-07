import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getLocalAppointmentDateError,
  getOfflineAppointmentSelectionErrors,
  isLocalAppointmentDateAvailable,
} from '../src/appointments/appointmentRules.js'

test('local appointment rules enforce notice, weekends and fixed Philippine holidays', () => {
  assert.equal(getLocalAppointmentDateError('2026-12-03', '2026-11-30'), '')
  assert.match(getLocalAppointmentDateError('2026-12-02', '2026-11-30'), /3 days/)
  assert.match(getLocalAppointmentDateError('2026-12-05', '2026-11-30'), /weekends/)
  assert.match(getLocalAppointmentDateError('2026-12-25', '2026-11-30'), /national holidays/)
  assert.equal(isLocalAppointmentDateAvailable('2026-12-03', '2026-11-30'), true)
})

test('local appointment rules reject invalid date keys and National Heroes Day', () => {
  assert.match(getLocalAppointmentDateError('2026-02-31', '2026-01-01'), /valid/)
  assert.match(getLocalAppointmentDateError('2026-08-31', '2026-08-01'), /national holidays/)
})

test('offline appointment selection accepts a locally valid preference without live availability', () => {
  assert.deepEqual(
    getOfflineAppointmentSelectionErrors('2026-12-31', '09:00', '2026-12-08'),
    {},
  )
})

test('offline appointment selection still requires a valid local date and a time', () => {
  assert.deepEqual(
    getOfflineAppointmentSelectionErrors('2026-12-25', '', '2026-12-08'),
    {
      appointmentDate: 'Appointments are unavailable on Philippine national holidays.',
      appointmentTime: 'Choose an appointment time.',
    },
  )
})
