const documentLabels = {
  birthCertificateGroom: 'PSA Birth Certificate (Groom)',
  certificateOfNoMarriageGroom: 'CENOMAR (Groom)',
  validIdGroom: 'Government Valid ID (Groom)',
  barangayClearanceGroom: 'Barangay Clearance / Residency (Groom)',
  additionalRequirementGroom: 'CEDULA (Groom)',
  birthCertificateBride: 'PSA Birth Certificate (Bride)',
  certificateOfNoMarriageBride: 'CENOMAR (Bride)',
  validIdBride: 'Government Valid ID (Bride)',
  barangayClearanceBride: 'Barangay Clearance / Residency (Bride)',
  additionalRequirementBride: 'CEDULA (Bride)',
}

export function getDocumentLabel(key) {
  return documentLabels[key] || key.replace(/([A-Z])/g, ' $1').trim()
}

export function isHiddenMarriageLicenseDocument(key) {
  return key === 'psaMarriageLicense'
    || key === 'psaMarriageLicenseGroom'
    || key === 'psaMarriageLicenseBride'
}
