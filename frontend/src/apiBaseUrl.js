const API_BASE_URL = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '')
const IS_UNCONFIGURED_PREVIEW = import.meta.env.VITE_VERCEL_ENV === 'preview' && !API_BASE_URL

export class ApiConfigurationError extends Error {
  constructor(message) {
    super(message)
    this.name = 'ApiConfigurationError'
  }
}

export function getApiUrl(resource) {
  if (IS_UNCONFIGURED_PREVIEW) {
    throw new ApiConfigurationError('Sign-in and registration are unavailable in this Preview until its isolated staging service is configured.')
  }
  if (/^https?:\/\//i.test(resource)) return resource
  const path = resource.startsWith('/') ? resource : `/${resource}`
  return API_BASE_URL ? `${API_BASE_URL}${path}` : path
}
