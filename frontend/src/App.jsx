import { lazy, Suspense, useEffect, useState } from 'react'
import { Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import './App.css'
import logoImage from './assets/wedrings-mark-small.png'
import { AuthProvider } from './pages/AuthContext'
import { useAuth } from './pages/auth'
import ProtectedRoute from './pages/ProtectedRoute'

const ApplicantDashboard = lazy(() => import('./pages/Dashboard/ApplicantDashboard'))
const NotificationsInbox = lazy(() => import('./pages/Dashboard/NotificationsInbox'))
const SuperAdminDashboard = lazy(() => import('./pages/Dashboard/SuperAdminDashboard'))
const ApplicantProfile = lazy(() => import('./pages/ApplicantProfile'))
const ApplicantRegistration = lazy(() => import('./pages/Registration/ApplicantRegistration'))
const ApplicantSignup = lazy(() => import('./pages/Registration/ApplicantSignup'))
const LoginPage = lazy(() => import('./pages/login/LoginPage'))
const PasswordRecoveryPage = lazy(() => import('./pages/login/PasswordRecoveryPage'))
const PrivacyPolicyPage = lazy(() => import('./pages/PrivacyPolicyPage'))

function PageLoadingFallback() {
  return <div className="page-loading" role="status">Loading page...</div>
}

function OfflineNotice() {
  const [offline, setOffline] = useState(() => !navigator.onLine)
  const [pending, setPending] = useState(0)
  const [syncError, setSyncError] = useState('')

  useEffect(() => {
    const handleOffline = () => setOffline(true)
    const handleOnline = () => setOffline(false)
    const handleSyncFailure = (event) => setSyncError(event.detail?.message || 'Some saved changes need attention.')
    const handleSyncSuccess = () => setSyncError('')
    const handleQueueChange = () => {
      import('./offlineQueue').then(({ getQueuedMutations }) => {
        return getQueuedMutations()
      }).then((items) => setPending(items.length)).catch((error) => {
        console.error('Unable to check saved offline changes:', error)
        setSyncError('Unable to check saved offline changes on this device.')
      })
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)
    window.addEventListener('wedrings:offline-queue-changed', handleQueueChange)
    window.addEventListener('wedrings:queue-item-failed', handleSyncFailure)
    window.addEventListener('wedrings:queue-item-synced', handleSyncSuccess)
    handleQueueChange()
    return () => {
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
      window.removeEventListener('wedrings:offline-queue-changed', handleQueueChange)
      window.removeEventListener('wedrings:queue-item-failed', handleSyncFailure)
      window.removeEventListener('wedrings:queue-item-synced', handleSyncSuccess)
    }
  }, [])

  if (!offline && pending === 0 && !syncError) return null

  return (
    <div className={`offline-notice ${offline ? '' : 'sync-notice'}`} role="status" aria-live="polite">
      <strong>{syncError ? 'Some saved changes need attention' : offline ? 'No internet connection' : 'Uploading saved changes'}</strong>
      <span>{syncError || (offline
        ? `${pending > 0 ? `${pending} change${pending === 1 ? '' : 's'} queued. ` : ''}You can complete the application form and attach PDF documents offline. They are saved on this device and will upload when internet returns; appointment availability is confirmed during sync.`
        : `${pending} pending change${pending === 1 ? '' : 's'} remaining.`)}</span>
    </div>
  )
}

function ApplicantLayout() {
  const navigate = useNavigate()
  const location = useLocation()
  const { user, logout } = useAuth()
  const [accountMenuOpen, setAccountMenuOpen] = useState(false)
  const displayName = user?.name || 'Applicant'
  const initials = displayName.split(' ').map((namePart) => namePart[0]).join('').slice(0, 2).toUpperCase()

  const sidebarItems = [
    { label: 'My Appointment', route: '/applicant/dashboard', icon: '⌂' },
    { label: 'New Application', route: '/applicant/registration', icon: '✎' },
  ]

  function handleLogout() {
    logout()
    navigate('/login', { replace: true })
  }

  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="brand-row">
          <span className="brand-mark" aria-label="WedRings logo">
            <img src={logoImage} alt="WedRings logo" className="brand-logo" />
          </span>
          <span className="brand-name">WEDRINGS</span>
          <div className="applicant-sidebar-account">
            <div className="applicant-sidebar-avatar">{initials}</div>
            <span className="applicant-sidebar-name">{displayName}</span>
            <button
              type="button"
              className="applicant-sidebar-account-toggle"
              aria-label="Open account menu"
              aria-expanded={accountMenuOpen}
              onClick={() => setAccountMenuOpen((open) => !open)}
            >
              ▾
            </button>
            {accountMenuOpen && (
              <div className="applicant-sidebar-account-menu" role="menu" aria-label="Account actions">
                <button type="button" role="menuitem" onClick={() => {
                  setAccountMenuOpen(false)
                  navigate('/applicant/profile')
                }}>Profile</button>
                <button type="button" role="menuitem" onClick={() => {
                  setAccountMenuOpen(false)
                  navigate('/applicant/notifications')
                }}>Notifications</button>
                <button type="button" role="menuitem" onClick={handleLogout}>Logout</button>
              </div>
            )}
          </div>
        </div>

        <nav className="sidebar-nav" aria-label="Applicant navigation">
          {sidebarItems.map((item) => {
            const active = location.pathname === item.route && !location.hash

            return (
              <button
                key={item.label}
                type="button"
                className={`nav-item ${active ? 'active' : ''}`}
                onClick={() => navigate(item.route)}
              >
                <span className="nav-icon" aria-hidden="true">{item.icon}</span>
                <span>{item.label}</span>
              </button>
            )
          })}
        </nav>

      </aside>

      <main className="app-content">
        <Outlet />
      </main>
    </div>
  )
}

function App() {
  return (
    <AuthProvider>
      <OfflineNotice />
      <Suspense fallback={<PageLoadingFallback />}>
        <Routes>
          <Route path="/" element={<Navigate to="/login" replace />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/forgot-password" element={<PasswordRecoveryPage mode="request" />} />
          <Route path="/reset-password" element={<PasswordRecoveryPage mode="reset" />} />
          <Route path="/register" element={<ApplicantSignup />} />
          <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
          <Route path="/applicant/login" element={<Navigate to="/login" replace />} />
          <Route path="/admin/login" element={<Navigate to="/login" replace />} />
          <Route path="/superadmin/login" element={<Navigate to="/login" replace />} />

          <Route element={<ProtectedRoute role="applicant" />}>
            <Route element={<ApplicantLayout />}>
              <Route path="/applicant/dashboard" element={<ApplicantDashboard />} />
              <Route path="/applicant/notifications" element={<NotificationsInbox />} />
              <Route path="/applicant/profile" element={<ApplicantProfile />} />
              <Route path="/applicant/registration" element={<ApplicantRegistration />} />
            </Route>
          </Route>

          <Route element={<ProtectedRoute roles={['admin', 'superadmin']} />}>
            <Route path="/admin/dashboard" element={<SuperAdminDashboard isAdmin />} />
            <Route path="/admin/profile" element={<ApplicantProfile />} />
            <Route path="/admin/verified-records" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/all-applications" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/new-submissions" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/appointments" element={<SuperAdminDashboard isAdmin />} />
            <Route path="/admin/reports" element={<SuperAdminDashboard isAdmin />} />
          </Route>

          <Route element={<ProtectedRoute role="superadmin" />}>
            <Route path="/superadmin/dashboard" element={<SuperAdminDashboard />} />
            <Route path="/superadmin/profile" element={<ApplicantProfile />} />
            <Route path="/superadmin/appointments" element={<SuperAdminDashboard />} />
            <Route path="/superadmin/reports" element={<SuperAdminDashboard />} />
            <Route path="/superadmin/staff-accounts" element={<SuperAdminDashboard />} />
            <Route path="/superadmin/backups" element={<SuperAdminDashboard />} />
          </Route>

          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Suspense>
    </AuthProvider>
  )
}

export default App
