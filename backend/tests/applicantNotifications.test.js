const assert = require('node:assert/strict');
const test = require('node:test');
const { buildApplicantEmailContent } = require('../applicantNotifications');

const OFFICE_LOCATION = "Municipal Civil Registrar's Office, Villaverde";

test('first counseling email includes the exact appointment date, time, and office', () => {
  const content = buildApplicantEmailContent(
    {
      firstCounselingDate: '2026-12-03',
      firstCounselingTime: '09:00',
      appointmentLocation: 'Villaverde',
    },
    'First counseling scheduled',
    'Counseling is scheduled.',
    'firstCounselingScheduled',
  );

  assert.match(content.text, /Appointment date: December 3, 2026/);
  assert.match(content.text, /Appointment time: 9:00 AM/);
  assert.ok(content.text.includes(`Office location: ${OFFICE_LOCATION}`));
  assert.match(content.html, /Appointment time: 9:00 AM/);
});

test('second counseling email uses the second appointment schedule and defaults the office to Villaverde', () => {
  const content = buildApplicantEmailContent(
    {
      secondAppointmentDate: '2026-12-10',
      secondAppointmentTime: '14:30',
    },
    'Second counseling appointment updated',
    'Counseling is rescheduled.',
    'secondAppointment',
  );

  assert.match(content.text, /Appointment date: December 10, 2026/);
  assert.match(content.text, /Appointment time: 2:30 PM/);
  assert.match(content.text, /Office location: Municipal Civil Registrar's Office, Villaverde/);
});

test('application received email includes the selected first appointment date, time, and office', () => {
  const content = buildApplicantEmailContent(
    {
      preferredAppointmentDate: '2026-12-15',
      preferredAppointmentTime: '08:00',
      appointmentDate: 'To be assigned by office',
      appointmentLocation: 'Villaverde',
    },
    'Application received',
    'We received the application.',
    'submitted',
  );

  assert.match(content.text, /Appointment date: December 15, 2026/);
  assert.match(content.text, /Appointment time: 8:00 AM/);
  assert.ok(content.text.includes(`Office location: ${OFFICE_LOCATION}`));
});

test('application status email uses an assigned appointment instead of the earlier preference', () => {
  const content = buildApplicantEmailContent(
    {
      preferredAppointmentDate: '2026-12-15',
      preferredAppointmentTime: '08:00',
      appointmentDate: '2026-12-16',
      appointmentTime: '10:00',
      appointmentLocation: 'Municipal Civil Registrar\'s Office, Villaverde',
    },
    'Application verified',
    'The application was verified.',
    'applicationStatus',
  );

  assert.match(content.text, /Appointment date: December 16, 2026/);
  assert.match(content.text, /Appointment time: 10:00 AM/);
  assert.doesNotMatch(content.text, /December 15, 2026/);
  assert.ok(content.text.includes(`Office location: ${OFFICE_LOCATION}`));
});
