const documentLabels = {
  couplePhotoBanns: 'Couple Photo for Marriage Banns',
  philippineCitizenshipProofGroom: 'Proof of Philippine Citizenship (Groom)',
  philippineCitizenshipProofBride: 'Proof of Philippine Citizenship (Bride)',
  birthCertificateGroom: 'PSA Birth Certificate (Groom)',
  certificateOfNoMarriageGroom: 'CENOMAR (Groom)',
  validIdGroom: 'Government Valid ID (Groom)',
  barangayClearanceGroom: 'Barangay Clearance / Residency (Groom)',
  additionalRequirementGroom: 'CEDULA (Groom) (Optional)',
  birthCertificateBride: 'PSA Birth Certificate (Bride)',
  certificateOfNoMarriageBride: 'CENOMAR (Bride)',
  validIdBride: 'Government Valid ID (Bride)',
  barangayClearanceBride: 'Barangay Clearance / Residency (Bride)',
  additionalRequirementBride: 'CEDULA (Bride) (Optional)',
}

export function getDocumentLabel(key) {
  return documentLabels[key] || key.replace(/([A-Z])/g, ' $1').trim()
}

export function isHiddenMarriageLicenseDocument(key) {
  return key === 'psaMarriageLicense'
    || key === 'psaMarriageLicenseGroom'
    || key === 'psaMarriageLicenseBride'
}
