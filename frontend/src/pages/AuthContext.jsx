import { useEffect, useState } from 'react'
import { AuthContext } from './auth'
import { ApiConfigurationError, getApiUrl } from '../apiBaseUrl'
import { parseApiResponse } from '../apiResponse'
import { flushMutationQueue, queueMutation } from '../offlineQueue'
import { PRIVACY_NOTICE_VERSION } from '../privacyNotice'

const OFFLINE_AUTH_KEY = 'wedrings-offline-auth'

async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const encoder = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  const digest = await crypto.subtle.deriveBits({
    name: 'PBKDF2',
    salt,
    iterations: 310000,
    hash: 'SHA-256',
  }, keyMaterial, 256)
  return {
    salt: Array.from(salt, (byte) => byte.toString(16).padStart(2, '0')).join(''),
    hash: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''),
  }
}

function readCachedOfflineAuth() {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_AUTH_KEY))
  } catch {
    return null
  }
}

function readStoredUser() {
  try {
    if (!sessionStorage.getItem('wedrings-token')) {
      sessionStorage.removeItem('wedrings-user')
      return null
    }

    return JSON.parse(sessionStorage.getItem('wedrings-user'))
  } catch {
    return null
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(readStoredUser)

  useEffect(() => {
    function expireSession() {
      sessionStorage.removeItem('wedrings-token')
      sessionStorage.removeItem('wedrings-user')
      setUser(null)
    }

    window.addEventListener('wedrings:session-expired', expireSession)
    function syncOfflineChanges() {
      flushMutationQueue().catch((error) => {
        console.error('Unable to sync saved offline changes:', error)
      })
    }
    function restoreSession(event) {
      setUser(event.detail)
    }

    const handleOnline = syncOfflineChanges
    const handleQueueChange = syncOfflineChanges
    if (navigator.onLine) syncOfflineChanges()
    window.addEventListener('online', handleOnline)
    window.addEventListener('wedrings:offline-queue-changed', handleQueueChange)
    window.addEventListener('wedrings:session-restored', restoreSession)
    const syncInterval = window.setInterval(syncOfflineChanges, 30000)
    return () => {
      window.removeEventListener('wedrings:session-expired', expireSession)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('wedrings:offline-queue-changed', handleQueueChange)
      window.removeEventListener('wedrings:session-restored', restoreSession)
      window.clearInterval(syncInterval)
    }
  }, [])

  async function login(email, password) {
    const cachedAuth = readCachedOfflineAuth()
    const normalizedEmail = email.trim().toLowerCase()

    async function signInFromCache() {
      const salt = new Uint8Array(cachedAuth?.passwordSalt?.match(/.{2}/g)?.map((byte) => parseInt(byte, 16)) || [])
      const passwordHash = await hashPassword(password, salt).catch(() => null)
      if (!cachedAuth
        || cachedAuth.email !== normalizedEmail
        || !passwordHash
        || cachedAuth.passwordHash !== passwordHash.hash) {
        return { success: false, message: 'This account has not signed in on this device before. Connect to the internet to sign in.' }
      }

      sessionStorage.setItem('wedrings-token', cachedAuth.token)
      sessionStorage.setItem('wedrings-user', JSON.stringify(cachedAuth.user))
      setUser(cachedAuth.user)
      return { success: true, role: cachedAuth.user.role }
    }

    if (!navigator.onLine) {
      return signInFromCache()
    }

    try {
      const response = await fetch(getApiUrl('/api/auth/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      })
      const result = await parseApiResponse(response)

      if (!response.ok) {
        if (response.status >= 500 && cachedAuth) return signInFromCache()
        return { success: false, message: result.message || 'Unable to sign in.' }
      }

      sessionStorage.setItem('wedrings-token', result.token)
      sessionStorage.setItem('wedrings-user', JSON.stringify(result.user))
      const passwordDigest = await hashPassword(password)
      localStorage.setItem(OFFLINE_AUTH_KEY, JSON.stringify({
        email: normalizedEmail,
        passwordHash: passwordDigest.hash,
        passwordSalt: passwordDigest.salt,
        user: result.user,
        token: result.token,
      }))
      setUser(result.user)
      flushMutationQueue().catch((error) => {
        console.error('Unable to sync saved offline changes after sign-in:', error)
      })
      return { success: true, role: result.user.role }
    } catch (error) {
      if (error instanceof ApiConfigurationError) {
        return { success: false, message: error.message }
      }
      if (cachedAuth) return signInFromCache()
      return { success: false, message: 'Unable to reach the sign-in service.' }
    }
  }

  async function register(name, email, password, privacyNoticeVersion) {
    const normalizedEmail = email.trim().toLowerCase()
    const passwordDigest = await hashPassword(password)
    const clientRegistrationId = crypto.randomUUID()
    const registrationPayload = {
      name: name.trim(),
      email: normalizedEmail,
      password,
      clientRegistrationId,
      privacyNoticeAccepted: privacyNoticeVersion === PRIVACY_NOTICE_VERSION,
      privacyNoticeVersion,
    }

    async function queueOfflineRegistration() {
      const user = {
        id: `offline-${normalizedEmail}`,
        name: name.trim(),
        email: normalizedEmail,
        role: 'applicant',
      }
      const token = `offline-pending-${crypto.randomUUID()}`
      await queueMutation('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(registrationPayload),
      })
      localStorage.setItem(OFFLINE_AUTH_KEY, JSON.stringify({
        email: normalizedEmail,
        passwordHash: passwordDigest.hash,
        passwordSalt: passwordDigest.salt,
        user,
        token,
      }))
      sessionStorage.setItem('wedrings-token', token)
      sessionStorage.setItem('wedrings-user', JSON.stringify(user))
      setUser(user)
      return { success: true, role: user.role, queued: true }
    }

    if (!navigator.onLine) return queueOfflineRegistration()

    try {
      const response = await fetch(getApiUrl('/api/auth/register'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(registrationPayload),
      })
      const result = await parseApiResponse(response)

      if (!response.ok) {
        if (response.status >= 500) return queueOfflineRegistration()
        return { success: false, message: result.message || 'Unable to create the account.' }
      }

      sessionStorage.setItem('wedrings-token', result.token)
      sessionStorage.setItem('wedrings-user', JSON.stringify(result.user))
      localStorage.setItem(OFFLINE_AUTH_KEY, JSON.stringify({
        email: normalizedEmail,
        passwordHash: passwordDigest.hash,
        passwordSalt: passwordDigest.salt,
        user: result.user,
        token: result.token,
      }))
      setUser(result.user)
      return { success: true, role: result.user.role }
    } catch (error) {
      if (error instanceof ApiConfigurationError) {
        return { success: false, message: error.message }
      }
      return queueOfflineRegistration()
    }
  }

  function logout() {
    sessionStorage.removeItem('wedrings-token')
    sessionStorage.removeItem('wedrings-user')
    setUser(null)
  }

  return <AuthContext.Provider value={{ user, login, register, logout }}>{children}</AuthContext.Provider>
}
