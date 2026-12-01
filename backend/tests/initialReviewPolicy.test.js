const assert = require('node:assert/strict');
const test = require('node:test');
const { validateFinalApplicationStatus, validateInitialReview } = require('../initialReviewPolicy');

test('initial approval requires every submitted document to be accepted', () => {
  assert.equal(validateInitialReview({
    status: 'For Review',
    initialReviewStatus: 'Pending',
    documents: {},
  }, 'Approved').status, 409);

  const application = {
    status: 'For Review',
    initialReviewStatus: 'Pending',
    documents: { birthCertificateGroom: 'pdf-data', validIdGroom: 'pdf-data' },
    documentReviews: { birthCertificateGroom: 'Accepted' },
  };

  assert.deepEqual(validateInitialReview(application, 'Approved'), {
    status: 409,
    message: 'Review and accept every submitted document before approving the initial review.',
  });
  assert.equal(validateInitialReview({
    ...application,
    documentReviews: { birthCertificateGroom: 'Accepted', validIdGroom: 'Accepted' },
  }, 'Approved'), null);
});

test('requesting changes requires a note and only applies before final review', () => {
  const application = { status: 'For Review', initialReviewStatus: 'Pending' };

  assert.equal(validateInitialReview(application, 'Needs Changes').status, 400);
  assert.equal(validateInitialReview(application, 'Needs Changes', 'Upload a clearer ID.'), null);
  assert.equal(validateInitialReview(application, 'Needs Changes', 'x'.repeat(1001)).status, 400);
  assert.equal(validateInitialReview({ ...application, status: 'Verified' }, 'Needs Changes', 'Fix this.').status, 409);
});

test('final decisions require an approved initial review', () => {
  assert.equal(validateFinalApplicationStatus({ initialReviewStatus: 'Pending' }, 'Verified').status, 409);
  assert.equal(validateFinalApplicationStatus({ initialReviewStatus: 'Approved' }, 'Verified'), null);
  assert.equal(validateFinalApplicationStatus({ initialReviewStatus: 'Pending' }, 'For Review'), null);
});
