export const appointmentTimeOptions = Array.from({ length: 8 }, (_, index) => {
  const hour = index + 8
  const value = `${String(hour).padStart(2, '0')}:00`
  const displayHour = hour % 12 || 12
  const period = hour >= 12 ? 'PM' : 'AM'
  return { value, label: `${displayHour}:00 ${period}` }
})

export function formatAppointmentTime(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return value

  const hour = Number(match[1])
  const period = hour >= 12 ? 'PM' : 'AM'
  const displayHour = hour % 12 || 12
  return `${displayHour}:${match[2]} ${period}`
}

export function formatAppointmentRange(value) {
  const match = /^(\d{2}):(\d{2})$/.exec(value)
  if (!match) return value

  const endHour = Number(match[1]) + 1
  const endValue = `${String(endHour).padStart(2, '0')}:${match[2]}`
  const start = formatAppointmentTime(value)
  const end = formatAppointmentTime(endValue)
  return `${start} – ${end}`
}
