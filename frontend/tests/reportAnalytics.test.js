import assert from 'node:assert/strict'
import test from 'node:test'
import {
  filterReportApplications,
  getApplicantAge,
  getApplicationReportDemographics,
  getMarriageCitizenshipCategory,
  getReportFilterOptions,
} from '../src/pages/Dashboard/reportAnalytics.js'

const sampleApplications = [
  {
    _id: 'mixed-review',
    createdAt: '2026-11-30T12:00:00.000Z',
    status: 'For Review',
    applicationData: {
      groomAge: '18',
      groomCitizenship: 'Naturalized Filipino',
      groomReligion: 'Catholic',
      groomResidenceBarangay: 'Barangay A',
      brideAge: '23',
      brideCitizenship: 'Korean',
      brideReligion: 'Muslim',
      brideResidenceBarangay: 'Barangay B',
    },
  },
  {
    _id: 'filipino-released',
    createdAt: '2026-11-29T12:00:00.000Z',
    status: 'Verified',
    licenseReleaseDate: '2026-12-10',
    groomDob: '01/15/1996',
    brideDob: '02/10/1999',
    applicationData: {
      groomCitizenship: 'Filipino',
      brideCitizenship: 'Dual Citizen',
      groomReligion: 'Catholic',
      brideReligion: 'Catholic',
      groomResidenceBarangay: 'Barangay A',
      brideResidenceBarangay: 'Barangay A',
    },
  },
  {
    _id: 'rejected-foreign',
    createdAt: '2026-11-28T12:00:00.000Z',
    status: 'Rejected',
    applicationData: {
      groomAge: '30',
      groomCitizenship: 'American',
      brideAge: '27',
      brideCitizenship: 'British',
    },
  },
]

test('gets applicant ages from saved age or birth date at application time', () => {
  assert.equal(getApplicantAge(sampleApplications[0], 'groom'), 18)
  assert.equal(getApplicantAge(sampleApplications[1], 'groom'), 30)
  assert.equal(getApplicantAge({ applicationData: { brideDob: '11/30/2008' }, createdAt: '2026-11-30T12:00:00Z' }, 'bride'), 18)
  assert.equal(getApplicantAge({ applicationData: { groomDob: '2026-12-01' }, createdAt: '2026-11-30T12:00:00Z' }, 'groom'), null)
  assert.equal(getApplicantAge({ applicationData: { brideDob: 'invalid' } }, 'bride'), null)
})

test('classifies mixed and naturalized citizenship without treating dual citizens as foreign', () => {
  assert.equal(getMarriageCitizenshipCategory(sampleApplications[0]), 'filipino-foreigner')
  assert.equal(getMarriageCitizenshipCategory(sampleApplications[1]), 'filipino-filipino')
  assert.equal(getMarriageCitizenshipCategory(sampleApplications[2]), 'foreigner-foreigner')
  assert.equal(getMarriageCitizenshipCategory({ applicationData: {} }), 'unspecified')
})

test('reports age requirements, applicants by religion and barangay, citizenship, and status', () => {
  const report = getApplicationReportDemographics(sampleApplications)

  assert.deepEqual(report.ageGroupCounts, {
    consent: 1,
    advice: 1,
    noRequirement: 4,
    under18: 0,
    unknown: 0,
  })
  assert.equal(report.ages.find(({ age }) => age === 18)?.count, 1)
  assert.equal(report.citizenshipCounts['filipino-foreigner'], 1)
  assert.equal(report.citizenshipCounts['filipino-filipino'], 1)
  assert.equal(report.applicationsWithNaturalizedApplicant, 1)
  assert.equal(report.naturalizedApplicants, 1)
  assert.equal(report.religions.find(({ label }) => label === 'Catholic')?.count, 3)
  assert.equal(report.religions.find(({ label }) => label === 'Muslim')?.count, 1)
  assert.equal(report.barangays.find(({ label }) => label === 'Barangay A')?.count, 3)
  assert.equal(report.barangays.find(({ label }) => label === 'Unspecified')?.count, 2)
  assert.deepEqual(report.statusCounts, { underReview: 1, approved: 1, rejected: 1, released: 1 })
})

test('combines report filters and exposes religion and barangay choices', () => {
  const filtered = filterReportApplications(sampleApplications, {
    ageGroup: 'consent',
    citizenship: 'filipino-foreigner',
    religion: 'Muslim',
    barangay: 'Barangay B',
    status: 'underReview',
  })
  const options = getReportFilterOptions(sampleApplications)

  assert.deepEqual(filtered.map(({ _id }) => _id), ['mixed-review'])
  assert.deepEqual(options.religions, ['Catholic', 'Muslim', 'Unspecified'])
  assert.deepEqual(options.barangays, ['Barangay A', 'Barangay B', 'Unspecified'])
})
