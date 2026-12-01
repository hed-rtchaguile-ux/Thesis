const assert = require('node:assert/strict');
const test = require('node:test');
const { getAdminAuditAction } = require('../adminAudit');

test('records successful admin mutations without including request payloads', () => {
  const auditAction = getAdminAuditAction({
    method: 'PUT',
    path: '/api/applications/64f000000000000000000001/admin-information',
    route: { path: '/api/applications/:id/admin-information' },
    params: { id: '64f000000000000000000001' },
    body: { groomFullName: 'Sensitive applicant data' },
    user: { role: 'admin' },
  }, 200);

  assert.equal(auditAction.action, 'admin.applications.id.admin-information.updated');
  assert.equal(auditAction.targetType, 'application');
  assert.equal(auditAction.targetId, '64f000000000000000000001');
  assert.deepEqual(auditAction.details, {
    method: 'PUT',
    route: '/api/applications/:id/admin-information',
    statusCode: 200,
  });
  assert.equal('body' in auditAction.details, false);
});

test('tracks sensitive admin reads but skips frequent application list polling', () => {
  const applicationRead = getAdminAuditAction({
    method: 'GET',
    path: '/api/applications/64f000000000000000000001',
    route: { path: '/api/applications/:id' },
    params: { id: '64f000000000000000000001' },
    user: { role: 'superadmin' },
  }, 200);
  const applicationListRead = getAdminAuditAction({
    method: 'GET',
    path: '/api/applications',
    route: { path: '/api/applications' },
    user: { role: 'admin' },
  }, 200);

  assert.equal(applicationRead.action, 'admin.applications.id.viewed');
  assert.equal(applicationListRead, null);
});

test('does not audit failed actions or applicant activity', () => {
  const request = {
    method: 'POST',
    path: '/api/admin/staff-accounts',
    route: { path: '/api/admin/staff-accounts' },
    user: { role: 'superadmin' },
  };

  assert.equal(getAdminAuditAction(request, 400), null);
  assert.equal(getAdminAuditAction({ ...request, user: { role: 'applicant' } }, 201), null);
});
