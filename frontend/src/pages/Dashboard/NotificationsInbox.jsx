import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { apiFetch, useAuth } from '../auth'
import { getApplicantNotifications } from './applicantNotifications'
import './ApplicantDashboard.css'

export default function NotificationsInbox() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()
  const displayName = user?.name || 'User'
  const initials = displayName.split(' ').map((namePart) => namePart[0]).join('').slice(0, 2).toUpperCase()
  const [applications, setApplications] = useState([])
  const [loadStatus, setLoadStatus] = useState('loading')
  const [loadError, setLoadError] = useState('')
  const [filter, setFilter] = useState('All')
  const [menuOpen, setMenuOpen] = useState(false)

  useEffect(() => {
    let active = true

    function refreshApplications() {
      apiFetch('/api/applications')
        .then(async (response) => {
          if (!response.ok) throw new Error('Unable to load your notifications.')
          return response.json()
        })
        .then((records) => {
          if (!active) return
          setApplications(records)
          setLoadError('')
          setLoadStatus('ready')
        })
        .catch((error) => {
          if (!active) return
          setLoadError(error.message)
          setLoadStatus('error')
        })
    }

    refreshApplications()
    const refreshTimer = window.setInterval(refreshApplications, 30000)
    window.addEventListener('focus', refreshApplications)

    return () => {
      active = false
      window.clearInterval(refreshTimer)
      window.removeEventListener('focus', refreshApplications)
    }
  }, [])

  const notifications = useMemo(() => getApplicantNotifications(applications), [applications])
  const unreadCount = notifications.filter((notification) => !notification.isRead).length
  const filterCounts = {
    All: notifications.length,
    Unread: unreadCount,
    Read: notifications.length - unreadCount,
  }
  const visibleNotifications = notifications.filter((notification) => (
    filter === 'All' || (filter === 'Unread' ? !notification.isRead : notification.isRead)
  ))
  const hasNoNotifications = notifications.length === 0

  function signOut() {
    logout()
    navigate('/login', { replace: true })
  }

  function openNotification(notification) {
    navigate('/applicant/dashboard', {
      state: {
        notificationToOpen: {
          applicationId: notification.application._id,
          notificationKey: notification.notificationKey,
        },
      },
    })
  }

  return (
    <section className="applicant-main">
      <header className="topbar">
        <div className="topbar-main">
          <h1>Notifications</h1>
          <p>Your application updates and reminders.</p>
        </div>
        <div className="topbar-user">
          <div className="user-avatar">{initials}</div>
          <span>{displayName}</span>
          <div className="user-menu-wrapper">
            <button
              type="button"
              className="mini-button"
              aria-label="Open user menu"
              aria-expanded={menuOpen}
              onClick={() => setMenuOpen((open) => !open)}
            >
              ▾
            </button>
            {menuOpen && (
              <div className="user-dropdown" role="menu" aria-label="User actions">
                <button type="button" className="dropdown-item" onClick={() => navigate('/applicant/profile')}>Profile</button>
                <button type="button" className="dropdown-item" onClick={() => {
                  setMenuOpen(false)
                  navigate('/applicant/notifications')
                }}>Notifications</button>
                <button type="button" className="dropdown-item danger" onClick={signOut}>Logout</button>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="notification-inbox">
        <div className="notification-inbox-heading">
          <div className="notification-inbox-heading-copy">
            <span className="notification-inbox-eyebrow">Applicant message center</span>
            <div className="notification-inbox-title-row">
              <span className="notification-inbox-title-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" fill="none">
                  <path d="M4.5 6.75h15v11.5h-15z" />
                  <path d="m5 7.5 7 5.5 7-5.5M4.75 15h4l1.25 2h4l1.25-2h4" />
                </svg>
              </span>
              <div>
                <h2>Inbox</h2>
                <p><strong>{unreadCount}</strong> unread {unreadCount === 1 ? 'message' : 'messages'}</p>
              </div>
            </div>
          </div>
          <button type="button" className="application-view-button notification-inbox-back" onClick={() => navigate('/applicant/dashboard')}>
            <span>Back to dashboard</span>
            <span aria-hidden="true">→</span>
          </button>
        </div>

        <div className="notification-inbox-filters" aria-label="Filter inbox">
          {['All', 'Unread', 'Read'].map((filterOption) => (
            <button
              key={filterOption}
              type="button"
              className={filter === filterOption ? 'active' : ''}
              aria-pressed={filter === filterOption}
              onClick={() => setFilter(filterOption)}
            >
              {filterOption}
              <span className="notification-filter-count">{filterCounts[filterOption]}</span>
            </button>
          ))}
        </div>

        {loadStatus === 'loading' && (
          <div className="notification-inbox-loading" role="status">
            <span className="notification-inbox-spinner" aria-hidden="true" />
            <span>Loading your inbox...</span>
          </div>
        )}
        {loadStatus === 'error' && (
          <div className="notification-inbox-error" role="alert">
            <span className="notification-inbox-error-icon" aria-hidden="true">!</span>
            <div>
              <strong>We couldn&apos;t load your inbox</strong>
              <p>{loadError}</p>
            </div>
          </div>
        )}
        {loadStatus === 'ready' && visibleNotifications.length === 0 && (
          <div className={`notification-inbox-empty ${hasNoNotifications ? 'is-new' : 'is-filtered'}`} role="status">
            <span className="notification-inbox-empty-icon" aria-hidden="true">
              <svg viewBox="0 0 64 64" fill="none">
                <path d="M13 18.5h38v29H13z" />
                <path d="m14 20 18 14 18-14M13.5 40h10l3.5 5h10l3.5-5h10" />
                <path d="M46 12.5v7" />
                <circle cx="46" cy="10" r="2" />
              </svg>
            </span>
            <span className="notification-inbox-empty-label">
              {hasNoNotifications ? 'Your inbox is ready' : `${filter} messages`}
            </span>
            <h3>{hasNoNotifications ? 'No updates just yet' : `No ${filter.toLowerCase()} notifications`}</h3>
            <p>
              {hasNoNotifications
                ? 'Application updates and appointment reminders will appear here as soon as they are available.'
                : 'Try another filter to see more of your application updates.'}
            </p>
          </div>
        )}
        {visibleNotifications.length > 0 && (
          <div className="notification-inbox-list">
            {visibleNotifications.map((notification) => (
              <article
                className={`notification-inbox-item ${notification.isRead ? 'read' : 'unread'}`}
                key={notification.id}
              >
                <span className="notification-inbox-indicator" aria-hidden="true" />
                <div className="notification-inbox-copy">
                  <div className="notification-inbox-item-heading">
                    <h3>{notification.title}</h3>
                    <span className={`notification-inbox-read-state ${notification.isRead ? 'is-read' : 'is-unread'}`}>
                      {notification.isRead ? 'Read' : 'Unread'}
                    </span>
                  </div>
                  <p>{notification.message}</p>
                  <small className="notification-inbox-application">
                    Application: {[notification.application.groomFullName, notification.application.brideFullName].filter(Boolean).join(' & ') || 'Couple'}
                  </small>
                </div>
                <button
                  type="button"
                  className="application-view-button"
                  onClick={() => openNotification(notification)}
                >
                  {notification.action}
                </button>
              </article>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
