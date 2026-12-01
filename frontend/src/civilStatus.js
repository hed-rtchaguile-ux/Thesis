const BASE_CIVIL_STATUS_OPTIONS = ['Single', 'Widowed', 'Annulled']
const FILIPINO_CITIZENSHIPS = new Set(['filipino', 'naturalized filipino', 'dual citizen'])

export function isFilipinoCitizen(citizenship) {
  const normalizedCitizenship = String(citizenship || '').trim().toLowerCase()
  return FILIPINO_CITIZENSHIPS.has(normalizedCitizenship)
}

export function getCivilStatusOptions(citizenship) {
  const normalizedCitizenship = String(citizenship || '').trim().toLowerCase()
  return normalizedCitizenship && !isFilipinoCitizen(normalizedCitizenship)
    ? [...BASE_CIVIL_STATUS_OPTIONS, 'Divorced']
    : BASE_CIVIL_STATUS_OPTIONS
}

export function isValidCivilStatus(civilStatus, citizenship) {
  return getCivilStatusOptions(citizenship).includes(civilStatus)
}
