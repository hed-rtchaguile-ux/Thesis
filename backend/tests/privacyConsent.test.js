const assert = require('node:assert/strict');
const test = require('node:test');
const { PRIVACY_NOTICE_VERSION, hasAcceptedPrivacyNotice } = require('../privacyConsent');

test('requires explicit acceptance of the current privacy notice version', () => {
  assert.equal(hasAcceptedPrivacyNotice({
    privacyNoticeAccepted: true,
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
  }), true);
  assert.equal(hasAcceptedPrivacyNotice({ privacyNoticeVersion: PRIVACY_NOTICE_VERSION }), false);
  assert.equal(hasAcceptedPrivacyNotice({
    privacyNoticeAccepted: false,
    privacyNoticeVersion: PRIVACY_NOTICE_VERSION,
  }), false);
  assert.equal(hasAcceptedPrivacyNotice({
    privacyNoticeAccepted: true,
    privacyNoticeVersion: 'outdated-version',
  }), false);
});
