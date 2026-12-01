import { getDocumentLabel, isHiddenMarriageLicenseDocument } from './documentLabels.js'
import {
  getFirstAppointmentAttendanceStatus,
  getFirstCounselingDate,
  getFirstCounselingTime,
} from './applicationSearch.js'

export function formatNotificationDate(value, time = '') {
  if (!value || value === 'To be assigned by office') return 'None'

  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return value
  const formattedDate = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', year: 'numeric' }).format(date)
  return time ? `${formattedDate} at ${time}` : formattedDate
}

export function getApplicantNotifications(applications, unreadOnly = false) {
  return applications.flatMap((application) => {
    const coupleNames = [application.groomFullName, application.brideFullName].filter(Boolean).join(' & ') || 'your application'
    const notificationReads = application.notificationReads || {}
    const notifications = []

    function addNotification(notificationKey, title, message, action) {
      const isRead = Boolean(notificationReads[notificationKey])
      if (unreadOnly && isRead) return
      notifications.push({
        id: `${application._id}-${notificationKey}`,
        application,
        notificationKey,
        title,
        message,
        action,
        isRead,
      })
    }

    if (application._id && application.createdAt) {
      addNotification(
        'submitted',
        'Application received',
        `We received the marriage license application for ${coupleNames}. You can follow updates in your WedRings account.`,
        'View application',
      )
    }

    if (application.paymentReceipt) {
      addNotification(
        'paymentReceipt',
        'Payment receipt uploaded',
        `Your payment receipt for ${coupleNames} has been received. Please wait for verification and check your WedRings account for updates.`,
        'View receipt status',
      )
    }

    if (application.appointmentDate && application.appointmentDate !== 'To be assigned by office') {
      addNotification(
        'appointment',
        'Appointment scheduled',
        `Your appointment for ${coupleNames} is scheduled for ${formatNotificationDate(application.appointmentDate, application.appointmentTime)}.`,
        'View appointment',
      )
    }

    const attendanceStatus = getFirstAppointmentAttendanceStatus(application)
    if (attendanceStatus === 'no-show') {
      addNotification(
        'firstAppointmentNoShow',
        'First appointment not attended',
        `The first appointment for ${coupleNames} was marked as not attended. Your application remains active. Please contact the office to reschedule.`,
        'View application',
      )
    }

    if (attendanceStatus === 'attended' && getFirstCounselingDate(application) && !getFirstCounselingTime(application)) {
      addNotification(
        'firstAppointmentApproved',
        'First appointment complete',
        `Your attendance at the first appointment for ${coupleNames} is confirmed. Your first counseling is planned for ${formatNotificationDate(getFirstCounselingDate(application))}; the office will confirm the time.`,
        'View application',
      )
    }

    if (attendanceStatus === 'attended' && getFirstCounselingDate(application) && getFirstCounselingTime(application)) {
      addNotification(
        'firstCounselingScheduled',
        'First counseling scheduled',
        `Your first counseling is scheduled for ${formatNotificationDate(getFirstCounselingDate(application), getFirstCounselingTime(application))}.`,
        'View counseling appointment',
      )
    }

    if (application.postingStartDate) {
      addNotification(
        'postingStarted',
        '10-day posting started',
        `The 10-day posting for ${coupleNames} began on ${formatNotificationDate(application.postingStartDate)}. Your marriage license is scheduled for release on ${formatNotificationDate(application.licenseReleaseDate)}.`,
        'View application',
      )
    }

    const statusNotifications = {
      'For Review': {
        title: 'Application under review',
        message: `The marriage license application for ${coupleNames} is now under review. We will notify you if more information is needed.`,
      },
      Verified: {
        title: 'Application verified',
        message: `The marriage license application for ${coupleNames} has been verified. Please check your WedRings account for updates.`,
      },
      Rejected: {
        title: 'Application needs updating',
        message: `Your application for ${coupleNames} was not approved. Please contact the office for assistance.`,
      },
    }

    if (application.statusNotificationAt && statusNotifications[application.status]) {
      const { title, message } = statusNotifications[application.status]
      addNotification('statusUpdate', title, message, 'View application')
    } else if (application.status === 'Rejected') {
      addNotification(
        'rejected',
        'Application needs updating',
        `Your application for ${coupleNames} was not approved. Please contact the office for assistance.`,
        'View application',
      )
    }

    if (application.initialReviewAt && application.initialReviewStatus === 'Approved') {
      addNotification(
        'initialReview',
        'Initial application review complete',
        `The initial review of the marriage license application for ${coupleNames} is complete and has been forwarded to the Super Admin for a final decision.`,
        'View application',
      )
    } else if (application.initialReviewAt && application.initialReviewStatus === 'Needs Changes') {
      addNotification(
        'initialReview',
        'Application corrections needed',
        `Please update the marriage license application for ${coupleNames}. Staff instructions: ${application.initialReviewNote || 'Contact the office for correction details.'}`,
        'View application',
      )
    }

    if (application.licenseReleaseDate) {
      addNotification(
        'licenseRelease',
        'Marriage license release',
        `Your marriage license is scheduled for release on ${formatNotificationDate(application.licenseReleaseDate)}.`,
        'View release date',
      )
    }

    Object.entries(application.documentReviews || {}).forEach(([documentKey, status]) => {
      if (isHiddenMarriageLicenseDocument(documentKey)) return
      if (status === 'Needs Redo') {
        const notificationKey = `redo-${documentKey}`
        const reviewNote = application.documentReviewNotes?.[documentKey]
        addNotification(
          notificationKey,
          'Document needs replacement',
          reviewNote
            ? `${getDocumentLabel(documentKey)} needs to be replaced for ${coupleNames}. Reviewer note: ${reviewNote}`
            : `${getDocumentLabel(documentKey)} needs to be replaced for ${coupleNames}.`,
          'View document status',
        )
      } else if (status === 'Accepted') {
        addNotification(
          `accepted-${documentKey}`,
          'Document verified',
          `${getDocumentLabel(documentKey)} for ${coupleNames} has been verified by the office. Please check for remaining application updates.`,
          'View document status',
        )
      }
    })

    return notifications
  })
}
