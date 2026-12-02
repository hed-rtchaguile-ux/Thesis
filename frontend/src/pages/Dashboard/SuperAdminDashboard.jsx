import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { apiFetch, useAuth } from '../auth'
import DocumentPreview from './DocumentPreview'
import LicenseReleaseControl from './LicenseReleaseControl'
import SecondAppointmentControl from './SecondAppointmentControl'
import AdminApplicationEditor from './AdminApplicationEditor'
import AdminAccountMenu from './AdminAccountMenu'
import BackupRecovery from './BackupRecovery'
import StaffAccounts from './StaffAccounts'
import { ReportCards } from './AdminTools'
import AppointmentCalendar from '../../appointments/AppointmentCalendar'
import {
  filterApplications,
  filterApplicationsByStatus,
  getApplicationWorkflowStatus,
  getAppointmentDate,
  getAppointmentDateKey,
  getAppointmentCounters,
  getAppointmentTime,
  getAppointmentWorkflowLabel,
  sortAppointments,
} from './applicationSearch'
import { getDocumentLabel, isHiddenMarriageLicenseDocument } from './documentLabels'
import { printExcelForm } from './printExcelForm'
import logoImage from '../../assets/wedrings-mark-small.png'
import './ApplicantDashboard.css'

const MAX_DOCUMENT_FILE_BYTES = 20 * 1024 * 1024
const ALLOWED_DOCUMENT_TYPES = ['application/pdf']

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result)
      else reject(new Error('Unable to read this file.'))
    }
    reader.onerror = () => reject(reader.error || new Error('Unable to read this file.'))
    reader.readAsDataURL(file)
  })
}

function getCurrentMonthKey() {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
}

export default function SuperAdminDashboard({ isAdmin = false }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const basePath = isAdmin ? '/admin' : '/superadmin'
  const isBackupPage = !isAdmin && location.pathname === `${basePath}/backups`
  const isStaffAccountsPage = !isAdmin && location.pathname === `${basePath}/staff-accounts`
  const displayName = user?.name || 'User'
  const firstName = displayName.split(' ')[0]
  const [applications, setApplications] = useState([])
  const [updatingId, setUpdatingId] = useState('')
  const [selectedApplicationId, setSelectedApplicationId] = useState('')
  const [selectedApplicationDetails, setSelectedApplicationDetails] = useState(null)
  const [detailsError, setDetailsError] = useState('')
  const [loadingDetails, setLoadingDetails] = useState(false)
  const detailsRequestRef = useRef(0)
  const [updatingDocumentKey, setUpdatingDocumentKey] = useState('')
  const [documentActionErrors, setDocumentActionErrors] = useState({})
  const [searchTerm, setSearchTerm] = useState('')
  const [statusFilter, setStatusFilter] = useState('All')
  const [loadError, setLoadError] = useState('')
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [appointmentCalendarMonth, setAppointmentCalendarMonth] = useState(getCurrentMonthKey)
  const [appointmentCalendarData, setAppointmentCalendarData] = useState(null)
  const [appointmentCalendarStatus, setAppointmentCalendarStatus] = useState('idle')
  const [selectedAppointmentDate, setSelectedAppointmentDate] = useState(`${getCurrentMonthKey()}-${String(new Date().getDate()).padStart(2, '0')}`)
  const [selectedAppointmentTime, setSelectedAppointmentTime] = useState('')
  const [officeHolidays, setOfficeHolidays] = useState([])
  const [newHolidayDate, setNewHolidayDate] = useState('')
  const [newHolidayName, setNewHolidayName] = useState('')
  const [holidayError, setHolidayError] = useState('')
  const [savingHoliday, setSavingHoliday] = useState(false)

  const loadApplications = useCallback(async () => {
    setIsRefreshing(true)
    try {
      const response = await apiFetch('/api/applications')
      if (!response.ok) throw new Error(`Unable to load applications (${response.status}).`)
      const fetchedApplications = await response.json()
      setApplications(Array.isArray(fetchedApplications) ? fetchedApplications : [])
      setLoadError('')
    } catch (error) {
      setLoadError(error.message || 'Unable to load applications.')
    } finally {
      setIsRefreshing(false)
    }
  }, [])

  useEffect(() => {
    if (!isBackupPage && !isStaffAccountsPage) void loadApplications()
  }, [isBackupPage, isStaffAccountsPage, loadApplications])

  const loadAppointmentCalendar = useCallback(async () => {
    setAppointmentCalendarStatus('loading')
    try {
      const [calendarResponse, holidaysResponse] = await Promise.all([
        apiFetch(`/api/appointment-calendar?month=${encodeURIComponent(appointmentCalendarMonth)}`),
        apiFetch(`/api/office-holidays?year=${encodeURIComponent(appointmentCalendarMonth.slice(0, 4))}`),
      ])
      const [calendarResult, holidaysResult] = await Promise.all([
        calendarResponse.json(),
        holidaysResponse.json(),
      ])
      if (!calendarResponse.ok) throw new Error(calendarResult.message || 'Unable to load appointment calendar.')
      if (!holidaysResponse.ok) throw new Error(holidaysResult.message || 'Unable to load yearly holidays.')
      if (!Array.isArray(calendarResult.days) || !Array.isArray(holidaysResult)) {
        throw new Error('The appointment calendar response was invalid.')
      }
      setAppointmentCalendarData(calendarResult)
      setOfficeHolidays(holidaysResult)
      setAppointmentCalendarStatus('ready')
      setHolidayError('')
    } catch (error) {
      setAppointmentCalendarStatus('error')
      setHolidayError(error.message || 'Unable to load appointment calendar.')
    }
  }, [appointmentCalendarMonth])

  useEffect(() => {
    if (location.pathname === `${basePath}/appointments`) void loadAppointmentCalendar()
  }, [basePath, loadAppointmentCalendar, location.pathname])

  async function toggleApplicationDetails(applicationId) {
    if (selectedApplicationId === applicationId) {
      closeApplicationDetails()
      return
    }

    const requestId = detailsRequestRef.current + 1
    detailsRequestRef.current = requestId
    setSelectedApplicationId(applicationId)
    setSelectedApplicationDetails(null)
    setLoadingDetails(true)
    setDetailsError('')
    try {
      const response = await apiFetch(`/api/applications/${applicationId}`)
      if (!response.ok) {
        const result = await response.json().catch(() => null)
        const serverError = typeof result?.error === 'string' ? result.error.trim() : ''
        const serverMessage = typeof result?.message === 'string' ? result.message.trim() : ''
        throw new Error(serverError || serverMessage || `Unable to load application details (${response.status}).`)
      }
      const application = await response.json()
      if (detailsRequestRef.current === requestId) setSelectedApplicationDetails(application)
    } catch (error) {
      if (detailsRequestRef.current === requestId) setDetailsError(error.message)
    } finally {
      if (detailsRequestRef.current === requestId) setLoadingDetails(false)
    }
  }

  function closeApplicationDetails() {
    detailsRequestRef.current += 1
    setSelectedApplicationId('')
    setLoadingDetails(false)
  }

  async function updateApplicationStatus(applicationId, status) {
    setUpdatingId(applicationId)
    setLoadError('')

    try {
      const response = await apiFetch(`/api/applications/${applicationId}/status`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })

      const updatedApplication = await response.json()
      if (!response.ok) throw new Error(updatedApplication.message || 'Unable to update application status.')
      setApplications((currentApplications) => currentApplications.map((application) => (
        application._id === updatedApplication._id ? updatedApplication : application
      )))
      setSelectedApplicationDetails((currentApplication) => (
        currentApplication?._id === updatedApplication._id ? updatedApplication : currentApplication
      ))
    } catch (error) {
      setLoadError(error.message || 'Unable to update application status.')
    } finally {
      setUpdatingId('')
    }
  }

  function confirmRejection(applicationId) {
    const confirmed = window.confirm('Make the final decision to reject this application? The applicant will be notified.')
    if (confirmed) updateApplicationStatus(applicationId, 'Rejected')
  }

  function confirmVerification(applicationId) {
    const confirmed = window.confirm('Give final approval to this application?')
    if (confirmed) updateApplicationStatus(applicationId, 'Verified')
  }

  async function updateInitialReview(applicationId, reviewStatus, reviewNote = '') {
    setUpdatingId(applicationId)
    setLoadError('')
    try {
      const response = await apiFetch(`/api/applications/${applicationId}/initial-review`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewStatus, reviewNote }),
      })
      const updatedApplication = await response.json()
      if (!response.ok) throw new Error(updatedApplication.message || 'Unable to update the initial review.')
      setApplications((currentApplications) => currentApplications.map((application) => (
        application._id === updatedApplication._id ? updatedApplication : application
      )))
      setSelectedApplicationDetails((currentApplication) => (
        currentApplication?._id === updatedApplication._id ? updatedApplication : currentApplication
      ))
    } catch (error) {
      setLoadError(error.message || 'Unable to update the initial review.')
    } finally {
      setUpdatingId('')
    }
  }

  function confirmInitialApproval(applicationId) {
    const confirmed = window.confirm('Approve the initial review and send this application to the Super Admin for a final decision? Every submitted document must be accepted first.')
    if (confirmed) void updateInitialReview(applicationId, 'Approved')
  }

  function requestInitialChanges(applicationId) {
    const reviewNote = window.prompt('Reject the initial review? Explain what the applicant must correct before final review.')
    if (reviewNote?.trim()) void updateInitialReview(applicationId, 'Needs Changes', reviewNote.trim())
  }

  async function updateDocumentReview(applicationId, documentKey, reviewStatus, reviewNote = '') {
    const actionErrorKey = `${applicationId}:${documentKey}`
    setUpdatingDocumentKey(documentKey)
    setDocumentActionErrors((currentErrors) => ({ ...currentErrors, [actionErrorKey]: '' }))
    try {
      const response = await apiFetch(`/api/applications/${applicationId}/documents/${documentKey}/review`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reviewStatus, reviewNote }),
      })
      const updatedApplication = await response.json()
      if (!response.ok) throw new Error(updatedApplication.message || 'Unable to update document review.')
      setApplications((currentApplications) => currentApplications.map((application) => (
        application._id === updatedApplication._id ? updatedApplication : application
      )))
      setSelectedApplicationDetails((currentApplication) => (
        currentApplication?._id === updatedApplication._id ? updatedApplication : currentApplication
      ))
    } catch (error) {
      setDocumentActionErrors((currentErrors) => ({
        ...currentErrors,
        [actionErrorKey]: error.message || 'Unable to update document review.',
      }))
    } finally {
      setUpdatingDocumentKey('')
    }
  }

  async function replaceApplicationDocument(applicationId, documentKey, file) {
    const actionErrorKey = `${applicationId}:${documentKey}`
    setDocumentActionErrors((currentErrors) => ({ ...currentErrors, [actionErrorKey]: '' }))
    if (!ALLOWED_DOCUMENT_TYPES.includes(file.type) || !file.name.toLowerCase().endsWith('.pdf')) {
      setDocumentActionErrors((currentErrors) => ({
        ...currentErrors,
        [actionErrorKey]: 'PDF file only.',
      }))
      return
    }
    if (file.size > MAX_DOCUMENT_FILE_BYTES) {
      setDocumentActionErrors((currentErrors) => ({
        ...currentErrors,
        [actionErrorKey]: 'The replacement file must be 20 MB or smaller.',
      }))
      return
    }

    setUpdatingDocumentKey(documentKey)
    try {
      const document = await readFileAsDataUrl(file)
      const response = await apiFetch(`/api/applications/${applicationId}/documents/${documentKey}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document }),
      })
      const updatedApplication = await response.json()
      if (!response.ok) throw new Error(updatedApplication.message || 'Unable to replace the application document.')
      setApplications((currentApplications) => currentApplications.map((application) => (
        application._id === updatedApplication._id ? updatedApplication : application
      )))
      setSelectedApplicationDetails((currentApplication) => (
        currentApplication?._id === updatedApplication._id ? updatedApplication : currentApplication
      ))
    } catch (error) {
      setDocumentActionErrors((currentErrors) => ({
        ...currentErrors,
        [actionErrorKey]: error.message || 'Unable to replace the application document.',
      }))
    } finally {
      setUpdatingDocumentKey('')
    }
  }

  const pendingCount = applications.filter((application) => application.status === 'For Review').length
  const verifiedCount = applications.filter((application) => application.status === 'Verified').length
  const selectedApplication = applications.find((application) => application._id === selectedApplicationId)
  const isAppointmentsPage = location.pathname === `${basePath}/appointments`
  const isReportsPage = location.pathname === `${basePath}/reports`
  const appointmentCounters = getAppointmentCounters(applications)
  const appointmentApplications = sortAppointments(applications, getAppointmentDateKey)
  const calendarApplications = appointmentApplications.map((application) => ({
    ...application,
    date: getAppointmentDateKey(getAppointmentDate(application)),
    time: getAppointmentTime(application),
  }))
  const statusApplications = isAppointmentsPage ? appointmentApplications : filterApplicationsByStatus(applications, statusFilter)
  const visibleApplications = filterApplications(statusApplications, searchTerm)

  async function addOfficeHoliday(event) {
    event.preventDefault()
    setSavingHoliday(true)
    setHolidayError('')
    try {
      const response = await apiFetch('/api/office-holidays', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: newHolidayDate, name: newHolidayName }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || 'Unable to add this holiday.')
      setNewHolidayDate('')
      setNewHolidayName('')
      await loadAppointmentCalendar()
    } catch (error) {
      setHolidayError(error.message || 'Unable to add this holiday.')
    } finally {
      setSavingHoliday(false)
    }
  }

  async function removeOfficeHoliday(holidayId) {
    setHolidayError('')
    try {
      const response = await apiFetch(`/api/office-holidays/${holidayId}`, { method: 'DELETE' })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || 'Unable to remove this holiday.')
      await loadAppointmentCalendar()
    } catch (error) {
      setHolidayError(error.message || 'Unable to remove this holiday.')
    }
  }

  return (
    <main className="applicant-shell admin-applicant-shell">
      <aside className="applicant-sidebar">
        <div className="brand-row">
          <span className="brand-mark" aria-label="WedRings logo">
            <img src={logoImage} alt="" className="brand-logo" />
          </span>
          <span className="brand-name">WEDRINGS</span>
        </div>

        <nav className="sidebar-nav" aria-label={isAdmin ? 'Admin navigation' : 'Super admin navigation'}>
          <button type="button" className={`nav-item ${!isAppointmentsPage && !isReportsPage && !isBackupPage && !isStaffAccountsPage ? 'active' : ''}`} onClick={() => navigate(`${basePath}/dashboard`)}>
            <span className="nav-icon" aria-hidden="true">⌂</span>
            <span>Dashboard</span>
          </button>
          <button type="button" className={`nav-item ${isAppointmentsPage ? 'active' : ''}`} onClick={() => navigate(`${basePath}/appointments`)}>
            <span className="nav-icon" aria-hidden="true">▦</span>
            <span>Appointments</span>
          </button>
          <button type="button" className={`nav-item ${isReportsPage ? 'active' : ''}`} onClick={() => navigate(`${basePath}/reports`)}><span className="nav-icon" aria-hidden="true">▤</span><span>Reports</span></button>
          {!isAdmin && <button type="button" className={`nav-item ${isStaffAccountsPage ? 'active' : ''}`} onClick={() => navigate(`${basePath}/staff-accounts`)}><span className="nav-icon" aria-hidden="true">♙</span><span>Staff Accounts</span></button>}
          {!isAdmin && <button type="button" className={`nav-item ${isBackupPage ? 'active' : ''}`} onClick={() => navigate(`${basePath}/backups`)}><span className="nav-icon" aria-hidden="true">▣</span><span>Backup &amp; Recovery</span></button>}
        </nav>
      </aside>

      <section className="applicant-main" id="admin-dashboard-top">
        <header className="topbar">
          <div className="topbar-main">
            <h1>Welcome, {firstName}!</h1>
            <p>{isAdmin ? 'Regular Admin staff review applications and documents and issue the initial decision.' : isBackupPage ? 'Manage encrypted database backups and recovery.' : isStaffAccountsPage ? 'Create Regular Admin staff accounts and manage their access.' : 'Municipal Civil Registrar/Attorney oversight and final application approval.'}</p>
          </div>

          <div className="topbar-user"><AdminAccountMenu basePath={basePath} displayName={displayName} canViewAuditLogs={!isAdmin} /></div>
        </header>

        <div className="dashboard-panel admin-dashboard-panel">
          {!isAppointmentsPage && !isBackupPage && !isStaffAccountsPage && <div className="welcome-banner">
            <div className="banner-icon" aria-hidden="true">▤</div>
            <div className="banner-copy">
              <h2>{isAdmin ? 'Regular Admin · Staff review' : 'Super Admin · Final oversight'}</h2>
              <p>{isAdmin ? 'Check application details and documents, then approve the initial review or request corrections. The Super Admin makes the final decision.' : 'Create staff accounts, view staff audit logs, and give final approval after the initial staff review.'}</p>
            </div>
          </div>}

          {isAppointmentsPage && <section className="admin-appointment-panel" aria-label="Appointment assignment">
            <div className="admin-appointment-panel-heading"><div><span className="admin-review-kicker">Applicant schedules</span><h2>Appointments</h2></div><span>{applications.filter((application) => getAppointmentDateKey(getAppointmentDate(application))).length} scheduled</span></div>
            <AppointmentCalendar
              mode="admin"
              month={appointmentCalendarMonth}
              onMonthChange={(month) => {
                setAppointmentCalendarMonth(month)
                setSelectedAppointmentDate(`${month}-01`)
                setSelectedAppointmentTime('')
              }}
              selectedDate={selectedAppointmentDate}
              selectedTime={selectedAppointmentTime}
              onDateSelect={(date) => {
                setSelectedAppointmentDate(date)
                setSelectedAppointmentTime('')
              }}
              onTimeSelect={setSelectedAppointmentTime}
              days={appointmentCalendarData?.days || []}
              loading={appointmentCalendarStatus === 'loading'}
              applications={calendarApplications}
              onApplicationOpen={(applicationId) => void toggleApplicationDetails(applicationId)}
            />
            {appointmentCalendarStatus === 'error' && <p className="admin-appointment-error" role="alert">{holidayError || 'Unable to load appointment calendar.'}</p>}

            <section className="admin-holiday-manager" aria-label="Yearly office holidays">
              <div className="admin-holiday-manager-heading">
                <div><h3>{appointmentCalendarMonth.slice(0, 4)} office holidays</h3><p>Add movable or special holidays published for this year.</p></div>
              </div>
              <form className="admin-holiday-form" onSubmit={(event) => void addOfficeHoliday(event)}>
                <label>Date
                  <input
                    type="date"
                    value={newHolidayDate}
                    min={`${appointmentCalendarMonth.slice(0, 4)}-01-01`}
                    max={`${appointmentCalendarMonth.slice(0, 4)}-12-31`}
                    onChange={(event) => setNewHolidayDate(event.target.value)}
                    required
                  />
                </label>
                <label>Holiday name
                  <input
                    type="text"
                    value={newHolidayName}
                    onChange={(event) => setNewHolidayName(event.target.value)}
                    maxLength={120}
                    placeholder="e.g. Eid'l Fitr"
                    required
                  />
                </label>
                <button type="submit" disabled={savingHoliday || !newHolidayDate || !newHolidayName.trim()}>
                  {savingHoliday ? 'Saving…' : 'Add holiday'}
                </button>
              </form>
              {holidayError && appointmentCalendarStatus !== 'error' && <p className="admin-appointment-error" role="alert">{holidayError}</p>}
              <ul className="admin-holiday-list">
                {officeHolidays.map((holiday) => (
                  <li key={holiday._id}>
                    <span><strong>{holiday.date}</strong> · {holiday.name}</span>
                    <button type="button" onClick={() => void removeOfficeHoliday(holiday._id)}>Remove</button>
                  </li>
                ))}
                {officeHolidays.length === 0 && <li className="admin-holiday-empty">No movable or special holidays added for this year.</li>}
              </ul>
            </section>
          </section>}

          {isReportsPage && <ReportCards applications={applications} showDateFilter />}
          {isBackupPage && <BackupRecovery />}
          {isStaffAccountsPage && <StaffAccounts />}

          {!isAppointmentsPage && !isReportsPage && !isBackupPage && !isStaffAccountsPage && <div className="summary-grid">
            <article className="summary-card">
              <div className="card-icon" aria-hidden="true">▣</div>
              <div className="summary-copy">
                <span>Total applications</span>
                <strong>{applications.length}</strong>
              </div>
            </article>

            <article className="summary-card">
              <div className="card-icon" aria-hidden="true">✓</div>
              <div className="summary-copy">
                <span>Verified</span>
                <strong>{verifiedCount}</strong>
              </div>
            </article>

            <article className="summary-card">
              <div className="card-icon" aria-hidden="true">🗓</div>
              <div className="summary-copy">
                <span>Pending review</span>
                <strong>{pendingCount}</strong>
              </div>
            </article>
          </div>}

          {!isAppointmentsPage && !isReportsPage && !isBackupPage && !isStaffAccountsPage && <section className="admin-appointment-counters" aria-labelledby="admin-appointment-counters-title">
            <h2 id="admin-appointment-counters-title">Appointment Counters</h2>
            <div className="summary-grid">
              <article className="summary-card">
                <div className="card-icon" aria-hidden="true">🗓</div>
                <div className="summary-copy">
                  <span>Total appointments</span>
                  <strong>{appointmentCounters.total}</strong>
                </div>
              </article>
              <article className="summary-card">
                <div className="card-icon" aria-hidden="true">◷</div>
                <div className="summary-copy">
                  <span>Today</span>
                  <strong>{appointmentCounters.today}</strong>
                </div>
              </article>
              <article className="summary-card">
                <div className="card-icon" aria-hidden="true">▦</div>
                <div className="summary-copy">
                  <span>This week</span>
                  <strong>{appointmentCounters.week}</strong>
                </div>
              </article>
              <article className="summary-card">
                <div className="card-icon" aria-hidden="true">▣</div>
                <div className="summary-copy">
                  <span>This month</span>
                  <strong>{appointmentCounters.month}</strong>
                </div>
              </article>
            </div>
          </section>}

          {!isReportsPage && !isBackupPage && !isStaffAccountsPage && <section className="quick-actions admin-review-panel" id="admin-queue">
            <div className="admin-section-heading">
              <div className="admin-section-title">
                <h3>{isAppointmentsPage ? 'Scheduled applicants' : isAdmin ? 'Initial Review Queue' : 'Final Approval Queue'}</h3>
                <button className="admin-refresh-button" type="button" onClick={() => void loadApplications()} disabled={isRefreshing} aria-label="Refresh applicants" title="Refresh applicants">
                  <svg className={isRefreshing ? 'is-spinning' : ''} viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path d="M20 11a8 8 0 0 0-14.9-3M4 4v4h4M4 13a8 8 0 0 0 14.9 3M20 20v-4h-4" />
                  </svg>
                </button>
              </div>
              <input className="admin-applicant-search" type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search names, email, or phone" aria-label="Search applicants" />
              {!isAppointmentsPage && <select className="admin-status-filter" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter applicants by status">
                {['All', 'Under Review', 'Verified', 'Complete', 'Rejected'].map((status) => <option key={status} value={status}>{status}</option>)}
              </select>}
            </div>

            {loadError && <p className="admin-empty-state" role="alert">{loadError}</p>}
            {visibleApplications.length === 0 && <p className="admin-empty-state">{searchTerm ? 'No applicants match your search.' : 'No submitted applicants yet.'}</p>}

            {visibleApplications.map((application) => {
              const appointmentDate = getAppointmentDate(application)
              const appointmentTime = getAppointmentTime(application)

              return (
                <div key={application._id}>
                  <div className={`admin-application-row${isAppointmentsPage ? ' has-appointment-schedule' : !isAdmin && application.status === 'Verified' ? ' has-license-release-control' : ''}`}>
                    <span className="admin-avatar">{application.groomFullName?.slice(0, 1)}{application.brideFullName?.slice(0, 1)}</span>
                    <div className="admin-application-copy">
                      <strong>{application.groomFullName} &amp; {application.brideFullName}</strong>
                      <small>{application.applicantEmail}</small>
                      {!isAppointmentsPage && (
                        <div className="admin-application-statuses">
                          <small className={`admin-workflow-status status-${getApplicationWorkflowStatus(application).toLowerCase().replace(/\s+/g, '-')}`}>{getApplicationWorkflowStatus(application)}</small>
                          {application.initialReviewStatus && <small className="admin-counseling-status">Initial staff review: {application.initialReviewStatus}</small>}
                          {getAppointmentDate(application) && (
                            <small className="admin-counseling-status first-counseling">{getAppointmentWorkflowLabel(application)}</small>
                          )}
                        </div>
                      )}
                    </div>
                    {isAppointmentsPage
                      ? <div className="admin-appointment-actions">
                        <button className="admin-details-button" type="button" onClick={() => void toggleApplicationDetails(application._id)}>{selectedApplicationId === application._id ? 'Hide details' : 'View details'}</button>
                        <small className="admin-schedule-date">{application.appointmentReference ? `${application.appointmentReference} · ` : ''}{appointmentDate ? `${appointmentDate} · ${appointmentTime || 'Time not set'}` : 'No appointment selected'}</small>
                      </div>
                      : <button className="admin-details-button" type="button" onClick={() => void toggleApplicationDetails(application._id)}>{selectedApplicationId === application._id ? 'Hide details' : 'View details'}</button>}
                    {!isAppointmentsPage && <>
                      {!isAdmin && <div className="admin-application-actions">
                        <button className="admin-verify-button" type="button" onClick={() => confirmVerification(application._id)} disabled={application.status === 'Verified' || application.status === 'Rejected' || application.initialReviewStatus !== 'Approved' || updatingId === application._id}>{updatingId === application._id ? 'Updating...' : application.status === 'Verified' ? 'Approved' : 'Final approve'}</button>
                        <button className="admin-reject-button" type="button" onClick={() => confirmRejection(application._id)} disabled={application.status === 'Verified' || application.status === 'Rejected' || application.initialReviewStatus !== 'Approved' || updatingId === application._id}>{updatingId === application._id ? 'Updating...' : application.status === 'Rejected' ? 'Rejected' : 'Final reject'}</button>
                      </div>}
                      {isAdmin && application.status === 'For Review' && (
                        <div className="admin-application-actions">
                          {application.initialReviewStatus === 'Approved'
                            ? <span className="staff-account-status">Initial review approved · awaiting final decision</span>
                            : <>
                              <button className="admin-verify-button" type="button" onClick={() => confirmInitialApproval(application._id)} disabled={updatingId === application._id}>{updatingId === application._id ? 'Updating…' : 'Approve initial'}</button>
                              <button className="admin-reject-button" type="button" onClick={() => requestInitialChanges(application._id)} disabled={updatingId === application._id}>{updatingId === application._id ? 'Updating…' : 'Reject initial'}</button>
                            </>}
                        </div>
                      )}
                      {application.status === 'Verified' && <LicenseReleaseControl application={application} onSaved={(updatedApplication) => setApplications((currentApplications) => currentApplications.map((item) => item._id === updatedApplication._id ? updatedApplication : item))} />}
                    </>}
                  </div>

                </div>
              )
            })}
          </section>}
        </div>
      </section>

      {selectedApplication && (
        <div className="review-modal-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeApplicationDetails()
        }}>
          <section className="review-modal" role="dialog" aria-modal="true" aria-labelledby="review-modal-title">
            <div className="review-modal-header">
              <div><span className="admin-review-kicker">{isAdmin ? 'Regular Admin · Initial review' : 'Super Admin · Final review'}</span><h2 id="review-modal-title">Application details</h2></div>
              <button type="button" className="review-modal-close" aria-label="Close application details" onClick={closeApplicationDetails}>×</button>
            </div>
          {loadingDetails ? <p className="admin-empty-state">Loading application details...</p>
            : detailsError ? <p className="admin-empty-state" role="alert">{detailsError}</p>
              : selectedApplicationDetails?._id === selectedApplication._id && <SuperAdminApplicationDetails
                application={selectedApplicationDetails}
                isAdmin={isAdmin}
                canApproveFirstCounseling
                canRecordFirstAppointmentAttendance={isAdmin}
                updatingDocumentKey={updatingDocumentKey}
                documentActionErrors={documentActionErrors}
                onDocumentReview={updateDocumentReview}
                onDocumentReplace={replaceApplicationDocument}
                onAppointmentSaved={(updatedApplication) => {
                  setApplications((currentApplications) => currentApplications.map((item) => item._id === updatedApplication._id ? updatedApplication : item))
                  setSelectedApplicationDetails(updatedApplication)
                }}
                onApplicationEdited={(updatedApplication) => {
                  setApplications((currentApplications) => currentApplications.map((item) => item._id === updatedApplication._id ? updatedApplication : item))
                  setSelectedApplicationDetails(updatedApplication)
                }}
              />}
          </section>
        </div>
      )}
    </main>
  )
}

function SuperAdminApplicationDetails({ application, isAdmin, canApproveFirstCounseling, canRecordFirstAppointmentAttendance, updatingDocumentKey, documentActionErrors, onDocumentReview, onDocumentReplace, onAppointmentSaved, onApplicationEdited }) {
  const documents = Object.entries(application.documents || {}).filter(([key]) => !isHiddenMarriageLicenseDocument(key))
  const documentReviews = application.documentReviews || {}
  const documentActionsLocked = application.initialReviewStatus === 'Approved'

  function requestDocumentRedo(documentKey) {
    const reviewNote = window.prompt('What does the applicant need to redo for this document?')
    if (reviewNote?.trim()) onDocumentReview(application._id, documentKey, 'Needs Redo', reviewNote.trim())
  }

  return (
    <div className="admin-details-panel">
      <div className="admin-details-group"><h4>Groom information</h4><p><strong>Name:</strong> {application.groomFullName || 'Not provided'}</p><p><strong>Date of birth:</strong> {application.groomDob || 'Not provided'}</p><p><strong>Gender:</strong> {application.groomGender || 'Not provided'}</p><p><strong>Civil status:</strong> {application.groomCivilStatus || 'Not provided'}</p><p><strong>Mobile:</strong> {application.groomMobile || 'Not provided'}</p><p><strong>Email:</strong> {application.groomEmail || 'Not provided'}</p></div>
      <div className="admin-details-group"><h4>Bride information</h4><p><strong>Name:</strong> {application.brideFullName || 'Not provided'}</p><p><strong>Date of birth:</strong> {application.brideDob || 'Not provided'}</p><p><strong>Gender:</strong> {application.brideGender || 'Not provided'}</p><p><strong>Civil status:</strong> {application.brideCivilStatus || 'Not provided'}</p><p><strong>Mobile:</strong> {application.brideMobile || 'Not provided'}</p><p><strong>Email:</strong> {application.brideEmail || 'Not provided'}</p></div>
      <div className="admin-details-group"><h4>Appointment and payment</h4><p><strong>Reference:</strong> {application.appointmentReference || 'Not assigned'}</p><p><strong>Applicant-selected date:</strong> {getAppointmentDate(application) || 'Not selected'}</p><p><strong>Applicant-selected time:</strong> {getAppointmentTime(application) || 'Not selected'}</p><p><strong>Location:</strong> {application.appointmentLocation || 'Not provided'}</p><p><strong>Payment:</strong> {application.paymentMethod || 'Not provided'}</p><p><strong>Amount:</strong> {application.paymentAmount || 'Not provided'}</p><p><strong>Status:</strong> {application.status || 'For Review'}</p></div>
      <div className="admin-details-group">
        <h4>Review and approval</h4>
        <p><strong>Initial staff review:</strong> {application.initialReviewStatus || 'Pending'}</p>
        {application.initialReviewNote && <p><strong>Staff correction note:</strong> {application.initialReviewNote}</p>}
        <p>{isAdmin
          ? 'Regular Admins complete the initial review and document checks. The Super Admin makes the final application decision.'
          : 'Final approval or rejection is available after a Regular Admin approves the initial review.'}</p>
      </div>
      <div className="admin-details-group">
        <h4>Over-the-counter payment receipt</h4>
        {application.paymentReceipt
          ? <details className="admin-document-disclosure"><summary>View payment receipt</summary><DocumentPreview label="Payment receipt" value={application.paymentReceipt} /></details>
          : <p>Not uploaded</p>}
      </div>
      <AdminApplicationEditor application={application} onSaved={onApplicationEdited} />
      <SecondAppointmentControl
        application={application}
        onSaved={onAppointmentSaved}
        canApproveFirstCounseling={canApproveFirstCounseling}
        canRecordFirstAppointmentAttendance={canRecordFirstAppointmentAttendance}
      />
      <div className="admin-details-group"><h4>Marriage license release</h4><p><strong>Release date:</strong> {application.licenseReleaseDate || 'Not announced'}</p></div>
      <div className="admin-details-group admin-document-review-list">
        <h4>Submitted documents</h4>
        {documentActionsLocked && <p>Document decisions are locked after the initial review is approved.</p>}
        {documents.length > 0 ? documents.map(([key, value]) => (
          <details className="admin-document-review-row admin-document-disclosure" key={key}>
            <summary>
              <span>{getDocumentLabel(key)}</span>
              <span className={`document-review-status ${documentReviews[key] === 'Needs Redo' ? 'needs-redo' : documentReviews[key] === 'Accepted' ? 'accepted' : ''}`}>
                {documentReviews[key] || 'Pending review'}
              </span>
            </summary>
            <DocumentPreview label={getDocumentLabel(key)} value={value} />
            <div className="admin-document-review-actions">
              <button type="button" className="admin-document-accept" disabled={documentActionsLocked || updatingDocumentKey === key} onClick={() => onDocumentReview(application._id, key, 'Accepted')}>Accept</button>
              <button type="button" className="admin-document-flag" disabled={documentActionsLocked || updatingDocumentKey === key} onClick={() => requestDocumentRedo(key)}>Needs redo</button>
              <label className={`admin-document-replace${updatingDocumentKey === key ? ' is-disabled' : ''}`}>
                Replace document (PDF file only)
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  aria-label={`Replace ${getDocumentLabel(key)}`}
                  disabled={documentActionsLocked || updatingDocumentKey === key}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) onDocumentReplace(application._id, key, file)
                  }}
                />
              </label>
            </div>
            {documentActionErrors[`${application._id}:${key}`] && <p className="admin-document-action-error" role="alert">{documentActionErrors[`${application._id}:${key}`]}</p>}
          </details>
        )) : <p>No documents listed.</p>}
      </div>
      <div className="admin-print-actions"><button type="button" className="admin-details-button" onClick={() => printExcelForm(application._id)}>Print form</button></div>
    </div>
  )
}
