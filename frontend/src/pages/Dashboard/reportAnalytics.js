import { getAgeFromDateParts } from '../../parentalRequirements.js'
import { getApplicationWorkflowStatus } from './applicationSearch.js'

const APPLICANTS = ['groom', 'bride']
const FILIPINO_CITIZENSHIPS = new Set(['filipino', 'naturalized filipino', 'dual citizen'])

function getApplicantValue(application, person, field) {
  const key = `${person}${field}`
  const savedValue = application.applicationData?.[key]
  return savedValue !== undefined && savedValue !== null && savedValue !== ''
    ? savedValue
    : application[key] ?? ''
}

function getDateOfBirthParts(value) {
  const normalizedValue = String(value || '').trim()
  const isoDate = /^(\d{4})-(\d{2})-(\d{2})$/.exec(normalizedValue)
  if (isoDate) return { year: isoDate[1], month: isoDate[2], day: isoDate[3] }

  const slashDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(normalizedValue)
  if (slashDate) return { month: slashDate[1], day: slashDate[2], year: slashDate[3] }

  return null
}

export function getApplicantAge(application, person) {
  const recordedAge = String(getApplicantValue(application, person, 'Age')).trim()
  if (recordedAge && /^\d{1,3}$/.test(recordedAge)) return Number(recordedAge)

  const dateOfBirth = getDateOfBirthParts(getApplicantValue(application, person, 'Dob'))
  const day = getApplicantValue(application, person, 'DobDay') || dateOfBirth?.day
  const month = getApplicantValue(application, person, 'DobMonth') || dateOfBirth?.month
  const year = getApplicantValue(application, person, 'DobYear') || dateOfBirth?.year
  if (!day || !month || !year) return null

  const submittedAt = new Date(application.createdAt)
  const referenceDate = Number.isNaN(submittedAt.getTime()) ? new Date() : submittedAt
  return getAgeFromDateParts(day, month, year, referenceDate)
}

function getAgeGroup(age) {
  if (age === null) return 'unknown'
  if (age < 18) return 'under18'
  if (age <= 20) return 'consent'
  if (age <= 24) return 'advice'
  return 'noRequirement'
}

function normalizeCategory(value) {
  return String(value || '').trim().toLocaleLowerCase()
}

function getCategoryLabel(value) {
  const normalizedValue = String(value || '').trim()
  if (!normalizedValue) return 'Unspecified'
  if (/^(muslim|islam)$/i.test(normalizedValue)) return 'Muslim'
  if (/^catholic$/i.test(normalizedValue)) return 'Catholic'
  return normalizedValue
}

function getApplicantReligion(application, person) {
  return getCategoryLabel(getApplicantValue(application, person, 'Religion'))
}

function getApplicantBarangay(application, person) {
  return getCategoryLabel(getApplicantValue(application, person, 'ResidenceBarangay'))
}

function getApplicantCitizenship(application, person) {
  return normalizeCategory(getApplicantValue(application, person, 'Citizenship'))
}

export function getMarriageCitizenshipCategory(application) {
  const groomCitizenship = getApplicantCitizenship(application, 'groom')
  const brideCitizenship = getApplicantCitizenship(application, 'bride')
  if (!groomCitizenship || !brideCitizenship) return 'unspecified'

  const groomIsFilipino = FILIPINO_CITIZENSHIPS.has(groomCitizenship)
  const brideIsFilipino = FILIPINO_CITIZENSHIPS.has(brideCitizenship)
  if (groomIsFilipino && brideIsFilipino) return 'filipino-filipino'
  if (groomIsFilipino !== brideIsFilipino) return 'filipino-foreigner'
  return 'foreigner-foreigner'
}

function getReportStatus(application) {
  const workflowStatus = getApplicationWorkflowStatus(application)
  if (workflowStatus === 'Rejected') return 'rejected'
  if (workflowStatus === 'Complete') return 'released'
  if (workflowStatus === 'Verified') return 'approved'
  return 'underReview'
}

function incrementCount(counts, label) {
  counts.set(label, (counts.get(label) || 0) + 1)
}

function countsToRows(counts, labelKey) {
  return [...counts.entries()]
    .map(([label, count]) => ({ [labelKey]: label, count }))
    .sort((first, second) => (
      second.count - first.count
      || String(first[labelKey]).localeCompare(String(second[labelKey]))
    ))
}

export function getReportFilterOptions(applications) {
  const religions = new Set()
  const barangays = new Set()

  applications.forEach((application) => {
    APPLICANTS.forEach((person) => {
      religions.add(getApplicantReligion(application, person))
      barangays.add(getApplicantBarangay(application, person))
    })
  })

  return {
    religions: [...religions].sort((first, second) => first.localeCompare(second)),
    barangays: [...barangays].sort((first, second) => first.localeCompare(second)),
  }
}

export function filterReportApplications(applications, filters) {
  return applications.filter((application) => {
    if (filters.ageGroup !== 'all'
      && !APPLICANTS.some((person) => getAgeGroup(getApplicantAge(application, person)) === filters.ageGroup)) {
      return false
    }

    if (filters.citizenship !== 'all') {
      const citizenshipCategory = getMarriageCitizenshipCategory(application)
      const hasNaturalizedApplicant = APPLICANTS.some((person) => (
        getApplicantCitizenship(application, person) === 'naturalized filipino'
      ))
      if (filters.citizenship === 'naturalized') {
        if (!hasNaturalizedApplicant) return false
      } else if (citizenshipCategory !== filters.citizenship) {
        return false
      }
    }

    if (filters.religion !== 'all'
      && !APPLICANTS.some((person) => getApplicantReligion(application, person) === filters.religion)) {
      return false
    }

    if (filters.barangay !== 'all'
      && !APPLICANTS.some((person) => getApplicantBarangay(application, person) === filters.barangay)) {
      return false
    }

    if (filters.status !== 'all') {
      const status = getReportStatus(application)
      if (filters.status === 'approved') {
        if (!['approved', 'released'].includes(status)) return false
      } else if (status !== filters.status) {
        return false
      }
    }

    return true
  })
}

export function getApplicationReportDemographics(applications) {
  const ageCounts = new Map()
  const religionCounts = new Map()
  const barangayCounts = new Map()
  const citizenshipCounts = {
    'filipino-filipino': 0,
    'filipino-foreigner': 0,
    'foreigner-foreigner': 0,
    unspecified: 0,
  }
  const ageGroupCounts = { consent: 0, advice: 0, noRequirement: 0, under18: 0, unknown: 0 }
  const statusCounts = { underReview: 0, approved: 0, rejected: 0, released: 0 }
  let naturalizedApplicants = 0
  let applicationsWithNaturalizedApplicant = 0

  applications.forEach((application) => {
    const marriageCitizenshipCategory = getMarriageCitizenshipCategory(application)
    citizenshipCounts[marriageCitizenshipCategory] += 1

    let hasNaturalizedApplicant = false
    APPLICANTS.forEach((person) => {
      const age = getApplicantAge(application, person)
      const ageGroup = getAgeGroup(age)
      ageGroupCounts[ageGroup] += 1
      if (age !== null) incrementCount(ageCounts, age)

      const citizenship = getApplicantCitizenship(application, person)
      if (citizenship === 'naturalized filipino') {
        naturalizedApplicants += 1
        hasNaturalizedApplicant = true
      }

      incrementCount(religionCounts, getApplicantReligion(application, person))
      incrementCount(barangayCounts, getApplicantBarangay(application, person))
    })
    if (hasNaturalizedApplicant) applicationsWithNaturalizedApplicant += 1

    const status = getReportStatus(application)
    if (status === 'released') statusCounts.released += 1
    if (status === 'approved' || status === 'released') statusCounts.approved += 1
    if (status === 'rejected') statusCounts.rejected += 1
    if (status === 'underReview') statusCounts.underReview += 1
  })

  return {
    ages: countsToRows(ageCounts, 'age').map(({ age, count }) => ({ age: Number(age), count })),
    ageGroupCounts,
    citizenshipCounts,
    naturalizedApplicants,
    applicationsWithNaturalizedApplicant,
    religions: countsToRows(religionCounts, 'label'),
    barangays: countsToRows(barangayCounts, 'label'),
    statusCounts,
  }
}
