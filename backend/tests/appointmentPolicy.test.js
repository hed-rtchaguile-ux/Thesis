const test = require('node:test');
const assert = require('node:assert/strict');
const {
  APPOINTMENT_CAPACITY_PER_SLOT,
  APPOINTMENT_TIME_OPTIONS,
  formatAppointmentReference,
  getAppointmentDateAvailability,
  getFixedPhilippineHoliday,
  getMinimumAppointmentDateKey,
  getMonthDateKeys,
  getAppointmentSlotAvailability,
  getAppointmentSlotKey,
} = require('../appointmentPolicy');

test('appointment schedule excludes the lunch hour and offers seven hourly slots', () => {
  assert.equal(APPOINTMENT_TIME_OPTIONS.length, 7);
  assert.equal(APPOINTMENT_TIME_OPTIONS[0].value, '08:00');
  assert.equal(APPOINTMENT_TIME_OPTIONS.at(-1).value, '15:00');
  assert.equal(APPOINTMENT_TIME_OPTIONS.some(({ value }) => value === '12:00'), false);
  assert.equal(APPOINTMENT_CAPACITY_PER_SLOT, 5);
});

test('appointment date rules enforce three days notice and block weekends and holidays', () => {
  assert.equal(getMinimumAppointmentDateKey('2026-11-30'), '2026-12-03');
  assert.equal(getAppointmentDateAvailability('2026-12-03', { todayKey: '2026-11-30' }).available, true);
  assert.equal(getAppointmentDateAvailability('2026-12-02', { todayKey: '2026-11-30' }).reason, 'minimum-notice');
  assert.equal(getAppointmentDateAvailability('2026-12-05', { todayKey: '2026-11-30' }).reason, 'weekend');
  assert.equal(getAppointmentDateAvailability('2026-12-25', { todayKey: '2026-11-30' }).holidayName, 'Christmas Day');
  assert.equal(getAppointmentDateAvailability('2026-12-04', {
    todayKey: '2026-11-30',
    holidays: [{ date: '2026-12-04', name: 'Office closure' }],
  }).holidayName, 'Office closure');
});

test('fixed Philippine holidays include the last Monday in August', () => {
  assert.equal(getFixedPhilippineHoliday('2026-08-31'), 'National Heroes Day');
  assert.equal(getFixedPhilippineHoliday('2026-08-24'), '');
});

test('month keys and booking references use the agreed formats', () => {
  assert.equal(getMonthDateKeys('2026-02').length, 28);
  assert.equal(getAppointmentSlotKey('2026-11-17', '08:00', 1), '2026-11-17|08:00|01');
  assert.equal(formatAppointmentReference('2026-11-17', 1), '111726-01');
});

test('slot availability never exceeds the five-booking capacity', () => {
  assert.deepEqual(getAppointmentSlotAvailability(4, true), {
    capacity: 5,
    bookedCount: 4,
    remaining: 1,
    available: true,
  });
  assert.equal(getAppointmentSlotAvailability(5, true).available, false);
  assert.equal(getAppointmentSlotAvailability(8, true).remaining, 0);
});
