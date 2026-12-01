import assert from 'node:assert/strict'
import test from 'node:test'
import { getApiErrorMessage, parseApiResponse } from '../src/apiResponse.js'

test('reports an actionable error when an API route returns an HTML page', async () => {
  const response = new Response('<!DOCTYPE html><html><body>Cannot GET /api/admin/staff-accounts</body></html>', {
    status: 404,
    headers: { 'Content-Type': 'text/html' },
  })

  await assert.rejects(parseApiResponse(response), /HTML page \(HTTP 404\).*backend deployment and \/api rewrite/)
})

test('preserves JSON API error messages for backup configuration failures', async () => {
  const response = new Response(JSON.stringify({
    message: 'Configure BACKUP_S3_BUCKET and BACKUP_S3_REGION before using cloud backups.',
  }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  })

  assert.equal(
    await getApiErrorMessage(response, 'Unable to load cloud backups.'),
    'Configure BACKUP_S3_BUCKET and BACKUP_S3_REGION before using cloud backups.',
  )
})
