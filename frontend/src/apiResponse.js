export async function parseApiResponse(response) {
  const body = await response.text()

  try {
    return body ? JSON.parse(body) : {}
  } catch {
    const contentType = response.headers.get('content-type') || ''
    const isHtml = contentType.includes('text/html') || /^\s*<(?:!doctype html|html|head|body)\b/i.test(body)
    if (isHtml) {
      throw new Error(`The API returned an HTML page (HTTP ${response.status}). Check the backend deployment and /api rewrite.`)
    }
    throw new Error(`The API returned invalid JSON (HTTP ${response.status}).`)
  }
}

export async function getApiErrorMessage(response, fallback) {
  try {
    const result = await parseApiResponse(response)
    return result?.message || fallback
  } catch (error) {
    return error.message || fallback
  }
}
