function getLocalTodayKey() {
  const now = new Date()
  const localDate = new Date(now.getTime() - now.getTimezoneOffset() * 60000)
  return localDate.toISOString().slice(0, 10)
}

export function getLocalAppointmentDateError(dateValue, todayKey = getLocalTodayKey(), noticeDays = 3) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) return 'Choose a valid appointment date.'
  const [year, month, day] = dateValue.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.toISOString().slice(0, 10) !== dateValue) return 'Choose a valid appointment date.'

  const minimumDate = new Date(`${todayKey}T00:00:00Z`)
  minimumDate.setUTCDate(minimumDate.getUTCDate() + noticeDays)
  if (dateValue < minimumDate.toISOString().slice(0, 10)) {
    return `Appointments must be booked at least ${noticeDays} days in advance.`
  }
  if (date.getUTCDay() === 0 || date.getUTCDay() === 6) return 'Appointments are unavailable on weekends.'

  const fixedHolidays = [
    '01-01', '04-09', '05-01', '06-12', '08-21',
    '11-01', '11-30', '12-08', '12-25', '12-30',
  ]
  if (fixedHolidays.includes(`${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`)
    || (month === 8 && date.getUTCDay() === 1 && day >= 25)) {
    return 'Appointments are unavailable on Philippine national holidays.'
  }
  return ''
}

export function isLocalAppointmentDateAvailable(dateValue, todayKey) {
  return !getLocalAppointmentDateError(dateValue, todayKey)
}

export function getOfflineAppointmentSelectionErrors(dateValue, timeValue, todayKey) {
  const errors = {}
  const dateError = getLocalAppointmentDateError(dateValue, todayKey)
  if (dateError) errors.appointmentDate = dateError
  if (!/^\d{2}:\d{2}$/.test(timeValue)) errors.appointmentTime = 'Choose an appointment time.'
  return errors
}
