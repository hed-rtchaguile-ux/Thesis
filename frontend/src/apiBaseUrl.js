const API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')
const IS_UNCONFIGURED_PREVIEW = import.meta.env.VITE_VERCEL_ENV === 'preview' && !API_BASE_URL

export function getApiUrl(resource) {
  if (IS_UNCONFIGURED_PREVIEW) {
    throw new Error('This Preview is blocked from the live API. Configure VITE_API_BASE_URL with an isolated staging backend.')
  }
  if (/^https?:\/\//i.test(resource)) return resource
  const path = resource.startsWith('/') ? resource : `/${resource}`
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path
}
