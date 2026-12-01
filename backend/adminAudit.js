const adminMutationMethods = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const adminReadRoutes = new Set([
  '/api/admin/audit-logs',
  '/api/admin/staff-accounts',
  '/api/admin/database-backups',
  '/api/applications/:id',
  '/api/applications/:id/print',
]);

function getAdminAuditAction(req, statusCode) {
  if (!['admin', 'superadmin'].includes(req.user?.role) || statusCode < 200 || statusCode >= 400) return null;

  const method = String(req.method || '').toUpperCase();
  const route = String(req.route?.path || req.path || '');
  const isMutation = adminMutationMethods.has(method);
  const isTrackedRead = method === 'GET' && adminReadRoutes.has(route);
  if (!isMutation && !isTrackedRead) return null;

  const operation = isMutation
    ? ({ POST: 'created', PUT: 'updated', PATCH: 'updated', DELETE: 'deleted' })[method]
    : 'viewed';
  const actionPath = route
    .replace(/^\/api\//, '')
    .replace(/[/:]+/g, '.')
    .replace(/[^A-Za-z0-9._-]/g, '')
    .replace(/^\.+|\.+$/g, '');

  return {
    action: `admin.${actionPath}.${operation}`,
    targetType: route.startsWith('/api/applications/') ? 'application' : 'admin-resource',
    ...(req.params?.id ? { targetId: String(req.params.id) } : {}),
    targetLabel: `${method} ${route}`,
    details: { method, route, statusCode },
  };
}

module.exports = { getAdminAuditAction };
