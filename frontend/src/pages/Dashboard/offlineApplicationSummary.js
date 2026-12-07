function getFullName(applicationData, person) {
  const directName = applicationData[`${person}FullName`]
  if (directName) return directName

  return [
    applicationData[`${person}FirstName`],
    applicationData[`${person}MiddleName`],
    applicationData[`${person}LastName`],
    applicationData[`${person}Suffix`],
  ].filter(Boolean).join(' ')
}

export function getQueuedApplicationSummaries(mutations, applicantEmail) {
  const normalizedEmail = String(applicantEmail || '').trim().toLowerCase()

  return mutations
    .filter((mutation) => mutation.resource === '/api/applications' && mutation.method === 'POST' && mutation.body)
    .map((mutation) => {
      const payload = JSON.parse(mutation.body)
      if (String(payload.applicantEmail || '').trim().toLowerCase() !== normalizedEmail) return null

      const applicationData = payload.applicationData && typeof payload.applicationData === 'object'
        ? payload.applicationData
        : payload

      return {
        _id: `offline-${payload.clientSubmissionId || mutation.id}`,
        clientSubmissionId: payload.clientSubmissionId,
        groomFullName: getFullName(applicationData, 'groom'),
        brideFullName: getFullName(applicationData, 'bride'),
        preferredAppointmentDate: payload.preferredAppointmentDate || applicationData.preferredAppointmentDate || '',
        preferredAppointmentTime: payload.preferredAppointmentTime || applicationData.preferredAppointmentTime || '',
        createdAt: mutation.createdAt,
        status: 'Pending sync',
        isOfflinePending: true,
      }
    })
    .filter(Boolean)
    .sort((left, right) => right.createdAt - left.createdAt)
}
