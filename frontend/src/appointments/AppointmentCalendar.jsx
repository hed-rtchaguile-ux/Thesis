import { appointmentTimeOptions, formatAppointmentRange } from '../appointmentTimeSlots'
import { isLocalAppointmentDateAvailable } from './appointmentRules'
import './AppointmentCalendar.css'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function getMonthDays(monthValue) {
  const [year, month] = monthValue.split('-').map(Number)
  const firstDay = new Date(Date.UTC(year, month - 1, 1)).getUTCDay()
  const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return [
    ...Array.from({ length: firstDay }, (_, index) => ({ key: `blank-${index}` })),
    ...Array.from({ length: dayCount }, (_, index) => ({
      key: `${monthValue}-${String(index + 1).padStart(2, '0')}`,
      date: `${monthValue}-${String(index + 1).padStart(2, '0')}`,
      day: index + 1,
    })),
  ]
}

function getFallbackReference(application, index, dateKey) {
  if (application.appointmentReference) return application.appointmentReference
  const datePart = `${dateKey.slice(5, 7)}${dateKey.slice(8, 10)}${dateKey.slice(2, 4)}`
  return `${datePart}-${String(index + 1).padStart(2, '0')}`
}

export default function AppointmentCalendar({
  mode = 'applicant',
  month,
  onMonthChange,
  selectedDate,
  selectedTime,
  onDateSelect,
  onTimeSelect,
  days = [],
  loading = false,
  offline = false,
  applications = [],
  onApplicationOpen,
}) {
  const dayByDate = new Map(days.map((day) => [day.date, day]))
  const monthDays = getMonthDays(month)
  const monthLabel = new Intl.DateTimeFormat('en-PH', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`))
  const selectedDay = dayByDate.get(selectedDate)
  const dateApplications = applications.filter((application) => application.date === selectedDate)
  const fallbackIndexById = new Map(
    [...dateApplications]
      .sort((left, right) => String(left._id).localeCompare(String(right._id)))
      .map((application, index) => [application._id, index]),
  )

  function changeMonth(offset) {
    const [year, monthNumber] = month.split('-').map(Number)
    const nextMonth = new Date(Date.UTC(year, monthNumber - 1 + offset, 1))
    onMonthChange(`${nextMonth.getUTCFullYear()}-${String(nextMonth.getUTCMonth() + 1).padStart(2, '0')}`)
  }

  function getDayState(dateKey) {
    const data = dayByDate.get(dateKey)
    if (mode === 'applicant' && offline && !data) {
      const available = isLocalAppointmentDateAvailable(dateKey)
      return {
        disabled: !available,
        available,
        slots: appointmentTimeOptions.map((slot) => ({
          ...slot,
          capacity: 5,
          bookedCount: 0,
          remaining: 5,
          available,
        })),
      }
    }
    return {
      disabled: mode === 'applicant' && (loading || !data?.available),
      available: Boolean(data?.available),
      slots: data?.slots || [],
      holidayName: data?.holidayName,
      disabledReason: data?.disabledReason,
    }
  }

  return (
    <div className={`appointment-calendar appointment-calendar-${mode}`}>
      <div className="appointment-calendar-month-heading">
        <h3>{monthLabel}</h3>
        <div className="appointment-calendar-month-navigation">
          <button type="button" onClick={() => changeMonth(-1)} aria-label="Previous month">‹</button>
          <button type="button" onClick={() => changeMonth(1)} aria-label="Next month">›</button>
        </div>
      </div>

      <div className="appointment-calendar-grid" role="grid" aria-label={`${monthLabel} appointments`}>
        {WEEKDAYS.map((weekday) => (
          <span className="appointment-calendar-weekday" role="columnheader" key={weekday}>{weekday}</span>
        ))}
        {monthDays.map((entry) => {
          if (!entry.date) return <span className="appointment-calendar-blank" key={entry.key} aria-hidden="true" />
          const dayState = getDayState(entry.date)
          const availableTimes = dayState.slots.filter((slot) => slot.available).length
          const booked = dayState.slots.reduce((total, slot) => total + (slot.bookedCount || 0), 0)
          const isFull = dayState.slots.length > 0 && dayState.slots.every((slot) => slot.remaining === 0)
          return (
            <button
              className={[
                'appointment-calendar-day',
                selectedDate === entry.date ? 'selected' : '',
                dayState.available ? 'available' : '',
                isFull ? 'fully-booked' : '',
                dayState.disabledReason === 'holiday' ? 'holiday' : '',
              ].filter(Boolean).join(' ')}
              type="button"
              key={entry.date}
              onClick={() => onDateSelect(entry.date)}
              disabled={dayState.disabled}
              aria-pressed={selectedDate === entry.date}
              aria-label={`${entry.date}${dayState.holidayName ? `, ${dayState.holidayName}` : ''}${isFull ? ', fully booked' : ''}`}
              title={dayState.holidayName || (isFull ? 'Fully booked' : '')}
            >
              <span>{entry.day}</span>
              {dayState.holidayName && <small className="appointment-calendar-day-holiday">{dayState.holidayName}</small>}
              {mode === 'admin' && booked > 0 && <small>{booked} booked</small>}
              {mode === 'applicant' && dayState.available && <small>{availableTimes} times open</small>}
              {mode === 'applicant' && isFull && <small>Full</small>}
            </button>
          )
        })}
      </div>

      {loading && <p className="appointment-calendar-status" role="status">Loading appointment availability…</p>}
      {offline && mode === 'applicant' && <p className="appointment-calendar-status" role="status">Offline: slot availability will be confirmed when the application syncs.</p>}

      <section className="appointment-calendar-slots" aria-label={mode === 'admin' ? 'Bookings by time slot' : 'Available appointment times'}>
        <div className="appointment-calendar-slots-heading">
          <h4>{selectedDate ? new Date(`${selectedDate}T00:00:00Z`).toLocaleDateString('en-PH', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : 'Select a date'}</h4>
          {selectedDay?.holidayName && <span>{selectedDay.holidayName}</span>}
        </div>
        {!selectedDate
          ? <p className="appointment-calendar-empty">Choose a date on the calendar to see hourly availability.</p>
          : <div className="appointment-calendar-slot-list">
            {appointmentTimeOptions.map((timeOption) => {
              const slot = selectedDay?.slots?.find((item) => item.value === timeOption.value)
                || (mode === 'applicant' && offline
                  ? { ...timeOption, capacity: 5, bookedCount: 0, remaining: 5, available: true }
                  : null)
              const slotApplications = dateApplications.filter((application) => application.time === timeOption.value)
              const isAvailable = Boolean(slot?.available)
              return (
                <article className={`appointment-calendar-slot${slot && !isAvailable ? ' unavailable' : ''}${selectedTime === timeOption.value ? ' selected' : ''}`} key={timeOption.value}>
                  <button
                    type="button"
                    className="appointment-calendar-slot-select"
                    onClick={() => onTimeSelect(timeOption.value)}
                    disabled={mode === 'applicant' && !isAvailable}
                    aria-pressed={selectedTime === timeOption.value}
                  >
                    <span className="appointment-calendar-slot-time">{formatAppointmentRange(timeOption.value)}</span>
                    <span className="appointment-calendar-slot-count">
                      {slot
                        ? mode === 'admin'
                          ? `${slot.bookedCount} / ${slot.capacity} booked`
                          : isAvailable
                            ? `${slot.remaining} of ${slot.capacity} available`
                            : slot.remaining === 0 ? 'Fully booked' : 'Unavailable'
                        : 'Availability unavailable'}
                    </span>
                  </button>
                  {mode === 'admin' && slotApplications.length > 0 && (
                    <div className="appointment-calendar-references">
                      {slotApplications.map((application) => (
                        <button
                          type="button"
                          className="appointment-calendar-reference"
                          key={application._id}
                          onClick={() => onApplicationOpen(application._id)}
                        >
                          {getFallbackReference(application, fallbackIndexById.get(application._id) || 0, selectedDate)}
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              )
            })}
          </div>}
      </section>
    </div>
  )
}
