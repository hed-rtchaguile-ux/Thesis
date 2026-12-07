import { getApiUrl } from './apiBaseUrl'

const DB_NAME = 'wedrings-offline'
const STORE_NAME = 'mutations'
let activeFlush

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const database = request.result
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true })
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function withStore(mode, operation) {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode)
    const store = transaction.objectStore(STORE_NAME)
    const request = operation(store)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => database.close()
  })
}

export async function queueMutation(resource, options = {}) {
  const headers = Object.fromEntries(new Headers(options.headers).entries())
  const record = {
    resource,
    method: (options.method || 'GET').toUpperCase(),
    headers,
    body: options.body || null,
    createdAt: Date.now(),
  }
  const id = await withStore('readwrite', (store) => store.add(record))
  window.dispatchEvent(new Event('wedrings:offline-queue-changed'))
  return id
}

export async function getQueuedMutations() {
  const database = await openDatabase()
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly')
    const store = transaction.objectStore(STORE_NAME)
    const request = store.getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => database.close()
  })
}

async function deleteMutation(id) {
  await withStore('readwrite', (store) => store.delete(id))
}

export function flushMutationQueue() {
  if (!activeFlush) {
    activeFlush = runMutationQueue().finally(() => {
      activeFlush = null
    })
  }
  return activeFlush
}

async function runMutationQueue() {
  if (!navigator.onLine) return 0

  const mutations = await getQueuedMutations()
  let uploaded = 0

  for (const mutation of mutations) {
    try {
      const headers = new Headers(mutation.headers)
      let cachedToken = ''
      try {
        cachedToken = JSON.parse(localStorage.getItem('wedrings-offline-auth') || '{}').token || ''
      } catch (error) {
        console.error('Unable to read the cached sync token:', error)
      }
      const token = sessionStorage.getItem('wedrings-token') || cachedToken
      if (token) headers.set('Authorization', `Bearer ${token}`)
      const response = await fetch(getApiUrl(mutation.resource), {
        method: mutation.method,
        headers,
        body: mutation.body,
      })

      if (!response.ok) {
        const result = response.status === 409
          ? await response.clone().json().catch(() => null)
          : null
        if (mutation.resource === '/api/applications'
          && result?.message === 'An application submission is already in progress for this account. Wait a moment and try again.') {
          break
        }
        if (response.status >= 400 && response.status < 500) {
          const errorResult = result || await response.clone().json().catch(() => null)
          await deleteMutation(mutation.id)
          window.dispatchEvent(new CustomEvent('wedrings:queue-item-failed', {
            detail: {
              resource: mutation.resource,
              status: response.status,
              message: errorResult?.message || `Unable to sync saved changes (HTTP ${response.status}).`,
            },
          }))
          if (response.status === 401) window.dispatchEvent(new Event('wedrings:session-expired'))
        }
        break
      }

      const needsResult = mutation.resource === '/api/auth/login'
        || mutation.resource === '/api/auth/register'
        || /^\/api\/applications\/[^/]+\/payment-receipt$/.test(mutation.resource)
      const result = needsResult ? await response.clone().json().catch(() => null) : null

      if (mutation.resource === '/api/auth/login' || mutation.resource === '/api/auth/register') {
        if (result?.token && result?.user) {
          sessionStorage.setItem('wedrings-token', result.token)
          sessionStorage.setItem('wedrings-user', JSON.stringify(result.user))
          let cachedAuth = {}
          try {
            cachedAuth = JSON.parse(localStorage.getItem('wedrings-offline-auth') || '{}')
          } catch (error) {
            console.error('Unable to read cached offline account details:', error)
          }
          localStorage.setItem('wedrings-offline-auth', JSON.stringify({
            ...cachedAuth,
            user: result.user,
            token: result.token,
          }))
          window.dispatchEvent(new CustomEvent('wedrings:session-restored', { detail: result.user }))
        }
      }

      await deleteMutation(mutation.id)
      uploaded += 1
      window.dispatchEvent(new CustomEvent('wedrings:queue-item-synced', {
        detail: { resource: mutation.resource, result },
      }))
    } catch {
      break
    }
  }

  window.dispatchEvent(new Event('wedrings:offline-queue-changed'))
  return uploaded
}
