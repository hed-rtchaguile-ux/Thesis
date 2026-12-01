import assert from 'node:assert/strict'
import test from 'node:test'
import { getApplicantNotifications } from '../src/pages/Dashboard/applicantNotifications.js'

const application = {
  _id: 'application-1',
  createdAt: '2026-12-01T00:00:00.000Z',
  groomFullName: 'Alex Applicant',
  brideFullName: 'Jordan Applicant',
  paymentReceipt: 'data:application/pdf;base64,JVBERi0x',
  documentReviews: {
    birthCertificate: 'Accepted',
    cenomar: 'Needs Redo',
  },
  documentReviewNotes: {
    cenomar: 'Upload a clearer copy.',
  },
}

test('receipt uploads and document review results appear in the applicant inbox', () => {
  const notifications = getApplicantNotifications([application])

  assert.equal(notifications.find((item) => item.notificationKey === 'paymentReceipt')?.title, 'Payment receipt uploaded')
  assert.equal(notifications.find((item) => item.notificationKey === 'accepted-birthCertificate')?.title, 'Document verified')
  assert.match(notifications.find((item) => item.notificationKey === 'redo-cenomar')?.message || '', /Upload a clearer copy/)
})

test('applicants can mark receipt and accepted-document notifications as read', () => {
  const notifications = getApplicantNotifications([{
    ...application,
    notificationReads: {
      paymentReceipt: '2026-12-01T01:00:00.000Z',
      'accepted-birthCertificate': '2026-12-01T01:00:00.000Z',
    },
  }])

  assert.equal(notifications.find((item) => item.notificationKey === 'paymentReceipt')?.isRead, true)
  assert.equal(notifications.find((item) => item.notificationKey === 'accepted-birthCertificate')?.isRead, true)
})
