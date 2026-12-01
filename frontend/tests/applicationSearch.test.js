import assert from 'node:assert/strict'
import test from 'node:test'
import {
  getAppointmentCounters,
  getAppointmentDate,
  getAppointmentTime,
} from '../src/pages/Dashboard/applicationSearch.js'

test('appointment display falls back to the applicant-selected schedule until office assignment', () => {
  const application = {
    appointmentDate: 'To be assigned by office',
    appointmentTime: '',
    preferredAppointmentDate: '2026-12-04',
    preferredAppointmentTime: '08:00',
  }

  assert.equal(getAppointmentDate(application), '2026-12-04')
  assert.equal(getAppointmentTime(application), '08:00')
})

test('appointment display reads older preferred schedules stored in applicationData', () => {
  const application = {
    appointmentDate: 'To be assigned by office',
    applicationData: {
      preferredAppointmentDate: '2026-12-04',
      preferredAppointmentTime: '09:00',
    },
  }

  assert.equal(getAppointmentDate(application), '2026-12-04')
  assert.equal(getAppointmentTime(application), '09:00')
})

test('assigned appointment takes precedence over the preferred schedule', () => {
  const application = {
    appointmentDate: '2026-12-07',
    appointmentTime: '10:00',
    preferredAppointmentDate: '2026-12-04',
    preferredAppointmentTime: '08:00',
  }

  assert.equal(getAppointmentDate(application), '2026-12-07')
  assert.equal(getAppointmentTime(application), '10:00')
})

test('appointment counters use Manila dates, Monday-based weeks, and calendar months', () => {
  const applications = [
    { preferredAppointmentDate: '2026-11-30' },
    { preferredAppointmentDate: '2026-12-01' },
    { preferredAppointmentDate: '2026-11-29' },
    { preferredAppointmentDate: '2026-11-15' },
    { appointmentDate: '2026-12-02', preferredAppointmentDate: '2026-11-30' },
    { appointmentDate: 'To be assigned by office' },
  ]

  assert.deepEqual(
    getAppointmentCounters(applications, new Date('2026-11-30T15:00:00.000Z')),
    { total: 5, today: 1, week: 3, month: 3 },
  )
})
