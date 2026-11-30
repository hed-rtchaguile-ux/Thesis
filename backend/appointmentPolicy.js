const APPOINTMENT_CAPACITY_PER_SLOT = 5;
const MINIMUM_APPOINTMENT_NOTICE_DAYS = 3;
const APPOINTMENT_TIME_OPTIONS = Array.from({ length: 8 }, (_, index) => {
  const hour = index + 8;
  const value = `${String(hour).padStart(2, '0')}:00`;
  const displayHour = hour % 12 || 12;
  const period = hour >= 12 ? 'PM' : 'AM';
  return { value, label: `${displayHour}:00 ${period}` };
});

function isValidDateKey(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function addDateDays(dateKey, days) {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function getMinimumAppointmentDateKey(todayKey, noticeDays = MINIMUM_APPOINTMENT_NOTICE_DAYS) {
  return addDateDays(todayKey, noticeDays);
}

function getFixedPhilippineHoliday(dateKey) {
  if (!isValidDateKey(dateKey)) return '';
  const [, month, day] = dateKey.split('-').map(Number);
  const fixedHolidays = {
    '1-1': "New Year's Day",
    '4-9': 'Araw ng Kagitingan',
    '5-1': 'Labor Day',
    '6-12': 'Independence Day',
    '8-21': 'Ninoy Aquino Day',
    '11-1': "All Saints' Day",
    '11-30': 'Bonifacio Day',
    '12-8': 'Feast of the Immaculate Conception',
    '12-25': 'Christmas Day',
    '12-30': 'Rizal Day',
  };
  const fixedHoliday = fixedHolidays[`${month}-${day}`];
  if (fixedHoliday) return fixedHoliday;

  const date = new Date(`${dateKey}T00:00:00Z`);
  if (month === 8 && date.getUTCDay() === 1 && day >= 25) return 'National Heroes Day';
  return '';
}

function getAppointmentDateAvailability(dateKey, {
  todayKey,
  holidays = [],
  noticeDays = MINIMUM_APPOINTMENT_NOTICE_DAYS,
} = {}) {
  if (!isValidDateKey(dateKey)) return { available: false, reason: 'invalid-date' };
  const minimumDate = getMinimumAppointmentDateKey(todayKey, noticeDays);
  if (dateKey < minimumDate) return { available: false, reason: 'minimum-notice', minimumDate };

  const dayOfWeek = new Date(`${dateKey}T00:00:00Z`).getUTCDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) return { available: false, reason: 'weekend' };

  const fixedHoliday = getFixedPhilippineHoliday(dateKey);
  if (fixedHoliday) return { available: false, reason: 'holiday', holidayName: fixedHoliday };

  const customHoliday = holidays.find((holiday) => holiday.date === dateKey);
  if (customHoliday) {
    return {
      available: false,
      reason: 'holiday',
      holidayName: customHoliday.name,
    };
  }

  return { available: true, reason: '' };
}

function getAppointmentSlotAvailability(bookedCount, dateAvailable, capacity = APPOINTMENT_CAPACITY_PER_SLOT) {
  const remaining = Math.max(0, capacity - bookedCount);
  return {
    capacity,
    bookedCount,
    remaining,
    available: dateAvailable && remaining > 0,
  };
}

function getMonthDateKeys(monthKey) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey)) return [];
  const [year, month] = monthKey.split('-').map(Number);
  const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: dayCount }, (_, index) => (
    `${monthKey}-${String(index + 1).padStart(2, '0')}`
  ));
}

function getAppointmentSlotKey(date, time, lane) {
  return `${date}|${time}|${String(lane).padStart(2, '0')}`;
}

function getAppointmentReferenceDatePart(dateKey) {
  return `${dateKey.slice(5, 7)}${dateKey.slice(8, 10)}${dateKey.slice(2, 4)}`;
}

function formatAppointmentReference(dateKey, sequence) {
  return `${getAppointmentReferenceDatePart(dateKey)}-${String(sequence).padStart(2, '0')}`;
}

module.exports = {
  APPOINTMENT_CAPACITY_PER_SLOT,
  APPOINTMENT_TIME_OPTIONS,
  MINIMUM_APPOINTMENT_NOTICE_DAYS,
  addDateDays,
  formatAppointmentReference,
  getAppointmentDateAvailability,
  getAppointmentReferenceDatePart,
  getAppointmentSlotAvailability,
  getAppointmentSlotKey,
  getFixedPhilippineHoliday,
  getMinimumAppointmentDateKey,
  getMonthDateKeys,
  isValidDateKey,
};
