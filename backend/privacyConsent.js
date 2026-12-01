const { version: PRIVACY_NOTICE_VERSION } = require('../privacy-notice-version.json');

function hasAcceptedPrivacyNotice(body) {
  return body?.privacyNoticeAccepted === true
    && body.privacyNoticeVersion === PRIVACY_NOTICE_VERSION;
}

module.exports = { PRIVACY_NOTICE_VERSION, hasAcceptedPrivacyNotice };
