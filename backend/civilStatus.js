const BASE_CIVIL_STATUS_OPTIONS = ['Single', 'Widowed', 'Annulled'];
const FILIPINO_CITIZENSHIPS = new Set(['filipino', 'naturalized filipino', 'dual citizen']);

function isFilipinoCitizen(citizenship) {
  const normalizedCitizenship = String(citizenship || '').trim().toLowerCase();
  return FILIPINO_CITIZENSHIPS.has(normalizedCitizenship);
}

function getAllowedCivilStatuses(citizenship) {
  const normalizedCitizenship = String(citizenship || '').trim().toLowerCase();
  return normalizedCitizenship && !isFilipinoCitizen(normalizedCitizenship)
    ? [...BASE_CIVIL_STATUS_OPTIONS, 'Divorced']
    : BASE_CIVIL_STATUS_OPTIONS;
}

module.exports = { getAllowedCivilStatuses };
