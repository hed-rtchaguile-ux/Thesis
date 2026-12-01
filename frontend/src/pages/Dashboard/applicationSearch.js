export function filterApplications(applications, searchTerm) {
  const normalizedSearch = searchTerm.trim().toLowerCase()
  if (!normalizedSearch) return applications
  return applications.filter((application) => [
    application.groomFullName,
    application.brideFullName,
    application.applicantEmail,
    application.groomEmail,
    application.brideEmail,
    application.groomMobile,
    application.brideMobile,
  ].some((value) => String(value || '').toLowerCase().includes(normalizedSearch)))
}

export function getApplicationWorkflowStatus(application) {
  if (application.status === 'Rejected') return 'Rejected'
  if (application.status === 'Verified' && application.licenseReleaseDate) return 'Complete'
  if (application.status === 'Verified') return 'Verified'
  return 'Under Review'
}

export function filterApplicationsByStatus(applications, status) {
  if (!status || status === 'All') return applications
  return applications.filter((application) => getApplicationWorkflowStatus(application) === status)
}

export function getAppointmentDate(application) {
  if (application.appointmentDate && application.appointmentDate !== 'To be assigned by office') return application.appointmentDate
  return application.preferredAppointmentDate || application.applicationData?.preferredAppointmentDate || ''
}

export function getAppointmentDateKey(value) {
  const normalizedValue = String(value || '').trim()
  let year
  let month
  let day

  if (/^\d{4}-\d{2}-\d{2}$/.test(normalizedValue)) {
    [year, month, day] = normalizedValue.split('-')
  } else {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(normalizedValue)
    if (!match) return ''
    const [, first, second, parsedYear] = match
    year = parsedYear
    month = Number(first) > 12 ? second : first
    day = Number(first) > 12 ? first : second
  }

  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  const parsedDate = new Date(`${dateKey}T00:00:00.000Z`)
  return !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === dateKey
    ? dateKey
    : ''
}

function getManilaDateKey(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}`
}

export function getAppointmentCounters(applications, now = new Date()) {
  const todayKey = getManilaDateKey(now)
  const todayDate = new Date(`${todayKey}T00:00:00.000Z`)
  const daysSinceMonday = (todayDate.getUTCDay() + 6) % 7
  const weekStart = new Date(todayDate)
  weekStart.setUTCDate(weekStart.getUTCDate() - daysSinceMonday)
  const weekEnd = new Date(weekStart)
  weekEnd.setUTCDate(weekEnd.getUTCDate() + 6)
  const weekStartKey = weekStart.toISOString().slice(0, 10)
  const weekEndKey = weekEnd.toISOString().slice(0, 10)
  const monthKey = todayKey.slice(0, 7)
  const counts = { total: 0, today: 0, week: 0, month: 0 }

  applications.forEach((application) => {
    const dateKey = getAppointmentDateKey(getAppointmentDate(application))
    if (!dateKey) return

    counts.total += 1
    if (dateKey === todayKey) counts.today += 1
    if (dateKey >= weekStartKey && dateKey <= weekEndKey) counts.week += 1
    if (dateKey.startsWith(monthKey)) counts.month += 1
  })

  return counts
}

export function getFirstAppointmentDate(application) {
  return getAppointmentDate(application)
}

export function getFirstAppointmentTime(application) {
  if (application.appointmentDate && application.appointmentDate !== 'To be assigned by office') {
    return application.appointmentTime || application.applicationData?.appointmentTime || ''
  }
  return application.preferredAppointmentTime
    || application.applicationData?.preferredAppointmentTime
    || application.appointmentTime
    || ''
}

export function getAppointmentTime(application) {
  return getAppointmentDate(application) ? getFirstAppointmentTime(application) : ''
}

export function getFirstAppointmentAttendanceStatus(application) {
  if (application.firstAppointmentAttendanceStatus) return application.firstAppointmentAttendanceStatus
  if (application.firstCounselingApprovedAt && application.secondAppointmentDate) return 'attended'
  return ''
}

export function getFirstCounselingDate(application) {
  return application.firstCounselingDate
    || (application.firstCounselingApprovedAt ? application.secondAppointmentDate : '')
    || ''
}

export function getFirstCounselingTime(application) {
  return application.firstCounselingTime
    || (application.firstCounselingApprovedAt ? application.secondAppointmentTime : '')
    || ''
}

export function getAppointmentWorkflowLabel(application) {
  const attendanceStatus = getFirstAppointmentAttendanceStatus(application)
  if (application.postingStartDate) {
    return `10-day posting · release ${application.licenseReleaseDate || 'pending'}`
  }
  if (application.firstCounselingCompletedAt) return '1st Counseling completed'
  if (attendanceStatus === 'attended') {
    if (!getFirstCounselingTime(application)) return 'First appointment complete · 1st Counseling time pending'
    return `1st Counseling · ${getFirstCounselingDate(application) || 'Scheduled'}`
  }
  if (attendanceStatus === 'no-show') return 'First appointment · No-show'
  return 'First appointment'
}

function getAppointmentTimeKey(value) {
  const normalizedValue = String(value || '').trim()
  const twentyFourHourTime = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(normalizedValue)
  if (twentyFourHourTime) return `${twentyFourHourTime[1]}:${twentyFourHourTime[2]}:${twentyFourHourTime[3] || '00'}`

  const twelveHourTime = /^(\d{1,2}):([0-5]\d)\s*(AM|PM)$/i.exec(normalizedValue)
  if (!twelveHourTime) return ''
  const hour = Number(twelveHourTime[1])
  if (hour < 1 || hour > 12) return ''
  const convertedHour = hour % 12 + (twelveHourTime[3].toUpperCase() === 'PM' ? 12 : 0)
  return `${String(convertedHour).padStart(2, '0')}:${twelveHourTime[2]}:00`
}

function getManilaDateTimeKey(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const dateParts = Object.fromEntries(parts.map(({ type, value }) => [type, value]))
  return `${dateParts.year}-${dateParts.month}-${dateParts.day}T${dateParts.hour}:${dateParts.minute}:${dateParts.second}`
}

export function hasAppointmentPassed(dateKey, time, now = new Date()) {
  if (!dateKey) return false
  const appointmentTimeKey = getAppointmentTimeKey(time) || '23:59:59'
  return `${dateKey}T${appointmentTimeKey}` < getManilaDateTimeKey(now)
}

function getAppointmentTimeValue(value) {
  const normalizedValue = String(value || '').trim()
  const twelveHourTime = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(normalizedValue)
  if (twelveHourTime) {
    const [, hourText, minuteText, meridiem] = twelveHourTime
    const hour = Number(hourText) % 12 + (meridiem.toUpperCase() === 'PM' ? 12 : 0)
    return hour * 60 + Number(minuteText)
  }

  const twentyFourHourTime = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(normalizedValue)
  if (twentyFourHourTime) return Number(twentyFourHourTime[1]) * 60 + Number(twentyFourHourTime[2])
  return Number.POSITIVE_INFINITY
}

export function sortAppointments(applications, getDateKey) {
  return [...applications].sort((firstApplication, secondApplication) => {
    const firstDate = getDateKey(getAppointmentDate(firstApplication))
    const secondDate = getDateKey(getAppointmentDate(secondApplication))
    if (firstDate && !secondDate) return -1
    if (!firstDate && secondDate) return 1
    if (firstDate !== secondDate) return firstDate.localeCompare(secondDate)

    const firstTime = getAppointmentTime(firstApplication)
    const secondTime = getAppointmentTime(secondApplication)
    const timeDifference = getAppointmentTimeValue(firstTime) - getAppointmentTimeValue(secondTime)
    if (timeDifference) return timeDifference

    const firstNames = `${firstApplication.groomFullName || ''} ${firstApplication.brideFullName || ''}`
    const secondNames = `${secondApplication.groomFullName || ''} ${secondApplication.brideFullName || ''}`
    return firstNames.localeCompare(secondNames)
  })
}
