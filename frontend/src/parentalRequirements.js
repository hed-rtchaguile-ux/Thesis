export function getAgeFromDateParts(dayValue, monthValue, yearValue, currentDate = new Date()) {
  const day = Number(dayValue || 0)
  const month = Number(monthValue || 0)
  const year = Number(yearValue || 0)
  if (!Number.isInteger(day) || !Number.isInteger(month) || !Number.isInteger(year) || !day || !month || !year) {
    return null
  }

  const birthDate = new Date(year, month - 1, day)
  if (birthDate.getFullYear() !== year || birthDate.getMonth() !== month - 1 || birthDate.getDate() !== day) {
    return null
  }

  const today = new Date(currentDate)
  today.setHours(0, 0, 0, 0)
  if (birthDate > today) return null

  let age = today.getFullYear() - birthDate.getFullYear()
  if (today.getMonth() < birthDate.getMonth()
    || (today.getMonth() === birthDate.getMonth() && today.getDate() < birthDate.getDate())) {
    age -= 1
  }

  return age
}

export function getParentalRequirement(age) {
  if (age >= 18 && age <= 20) return 'consent'
  if (age >= 21 && age <= 24) return 'advice'
  return null
}
