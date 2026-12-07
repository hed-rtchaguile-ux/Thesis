import assert from 'node:assert/strict'
import test from 'node:test'
import { getQueuedApplicationSummaries } from '../src/pages/Dashboard/offlineApplicationSummary.js'

test('queued application summaries show only this applicant without retaining document data', () => {
  const mutations = [
    {
      id: 1,
      resource: '/api/applications',
      method: 'POST',
      createdAt: 10,
      body: JSON.stringify({
        clientSubmissionId: 'submission-1',
        applicantEmail: 'Applicant@example.com',
        groomFirstName: 'Alex',
        groomLastName: 'Applicant',
        brideFullName: 'Jordan Applicant',
        preferredAppointmentDate: '2026-12-31',
        preferredAppointmentTime: '09:00',
        documents: { couplePhotoBanns: 'data:application/pdf;base64,private-document' },
      }),
    },
    {
      id: 2,
      resource: '/api/applications',
      method: 'POST',
      createdAt: 20,
      body: JSON.stringify({ applicantEmail: 'someone-else@example.com' }),
    },
    {
      id: 3,
      resource: '/api/auth/register',
      method: 'POST',
      createdAt: 30,
      body: JSON.stringify({ email: 'applicant@example.com' }),
    },
  ]

  const summaries = getQueuedApplicationSummaries(mutations, 'applicant@example.com')

  assert.equal(summaries.length, 1)
  assert.deepEqual(summaries[0], {
    _id: 'offline-submission-1',
    clientSubmissionId: 'submission-1',
    groomFullName: 'Alex Applicant',
    brideFullName: 'Jordan Applicant',
    preferredAppointmentDate: '2026-12-31',
    preferredAppointmentTime: '09:00',
    createdAt: 10,
    status: 'Pending sync',
    isOfflinePending: true,
  })
})
