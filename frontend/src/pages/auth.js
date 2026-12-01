import { createContext, useContext } from 'react'
import { queueMutation } from '../offlineQueue'
import { getApiUrl } from '../apiBaseUrl'

export const AuthContext = createContext(null)

export function useAuth() {
  return useContext(AuthContext)
}

export const demoAccounts = {
  applicant: {
    email: 'applicant@wedrings.test',
    password: 'Applicant123!',
    name: 'Jamie Applicant',
  },
  admin: {
    email: 'admin@wedrings.test',
    password: 'Admin123!',
    name: 'Portal Administrator',
  },
  superadmin: {
    email: 'superadmin@wedrings.test',
    password: 'SuperAdmin123!',
    name: 'Super Administrator',
  },
}

export function apiFetch(resource, options = {}) {
  let apiUrl
  try {
    apiUrl = getApiUrl(resource)
  } catch (error) {
    return Promise.reject(error)
  }

  const headers = new Headers(options.headers)
  const token = sessionStorage.getItem('wedrings-token')
  if (token) headers.set('Authorization', `Bearer ${token}`)

  const method = (options.method || 'GET').toUpperCase()
  const mayQueue = (resource === '/api/applications' && method === 'POST')
    || (/^\/api\/applications\/[^/]+\/payment-receipt$/.test(resource) && method === 'PUT')

  function offlineResponse() {
    return new Response(JSON.stringify({
      queued: true,
      message: 'Saved on this device. It will sync to the database when internet is restored.',
    }), {
      status: 202,
      statusText: 'Accepted Offline',
      headers: {
        'Content-Type': 'application/json',
        'X-WedRings-Offline-Queued': 'true',
      },
    })
  }

  if (!navigator.onLine && mayQueue) {
    return queueMutation(resource, { ...options, headers }).then(offlineResponse)
  }

  return fetch(apiUrl, { ...options, headers }).then((response) => {
    if (response.status === 401) {
      window.dispatchEvent(new Event('wedrings:session-expired'))
    }
    if (mayQueue && response.status >= 500) {
      return queueMutation(resource, { ...options, headers }).then(offlineResponse)
    }
    return response
  }).catch((error) => {
    if (mayQueue && error instanceof TypeError) {
      return queueMutation(resource, { ...options, headers }).then(offlineResponse)
    }
    throw error
  })
}
