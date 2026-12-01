const FINAL_APPLICATION_STATUSES = new Set(['Verified', 'Rejected']);
const INITIAL_REVIEW_STATUSES = new Set(['Approved', 'Needs Changes']);
const HIDDEN_DOCUMENT_KEYS = new Set([
  'psaMarriageLicense',
  'psaMarriageLicenseGroom',
  'psaMarriageLicenseBride',
]);

function getEntries(value) {
  if (value instanceof Map) return [...value.entries()];
  if (value && typeof value === 'object' && !Array.isArray(value)) return Object.entries(value);
  return [];
}

function validateInitialReview(application, reviewStatus, reviewNote = '') {
  if (!INITIAL_REVIEW_STATUSES.has(reviewStatus)) {
    return { status: 400, message: 'Choose an initial approval or request changes.' };
  }
  if (application.status !== 'For Review') {
    return { status: 409, message: 'Only applications under review can receive an initial decision.' };
  }
  if (application.initialReviewStatus === 'Approved') {
    return { status: 409, message: 'This application has already been forwarded for final approval.' };
  }
  if (reviewStatus === 'Needs Changes' && !String(reviewNote || '').trim()) {
    return { status: 400, message: 'Explain what the applicant needs to correct.' };
  }
  if (reviewStatus === 'Needs Changes' && String(reviewNote).trim().length > 1000) {
    return { status: 400, message: 'Keep correction instructions to 1,000 characters or fewer.' };
  }
  if (reviewStatus === 'Approved') {
    const documentReviews = new Map(getEntries(application.documentReviews));
    const submittedDocuments = getEntries(application.documents)
      .filter(([key]) => !HIDDEN_DOCUMENT_KEYS.has(key));
    if (submittedDocuments.length === 0) {
      return { status: 409, message: 'The application has no submitted documents to review.' };
    }
    const pendingDocuments = submittedDocuments
      .filter(([key]) => documentReviews.get(key) !== 'Accepted');
    if (pendingDocuments.length > 0) {
      return { status: 409, message: 'Review and accept every submitted document before approving the initial review.' };
    }
  }
  return null;
}

function validateFinalApplicationStatus(application, status) {
  if (!FINAL_APPLICATION_STATUSES.has(status)) return null;
  if (application.initialReviewStatus !== 'Approved') {
    return { status: 409, message: 'A Regular Admin must approve the initial review before a final decision.' };
  }
  return null;
}

module.exports = {
  validateFinalApplicationStatus,
  validateInitialReview,
};
