import { useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router-dom'
import { useAuth } from '../auth'
import { PRIVACY_NOTICE_VERSION } from '../../privacyNotice'
import logoImage from '../../assets/wedrings-mark-small.png'
import '../login/LoginPage.css'

export default function ApplicantSignup() {
  const { user, register } = useAuth()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [privacyNoticeAccepted, setPrivacyNoticeAccepted] = useState(false)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  if (user) return <Navigate to={`/${user.role}/dashboard`} replace />

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')

    if (!email.trim().toLowerCase().endsWith('@gmail.com')) {
      setError('Enter your Gmail address, ending in @gmail.com.')
      return
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    if (!privacyNoticeAccepted) {
      setError('Read and accept the Data Privacy Notice before creating your account.')
      return
    }

    setIsSubmitting(true)
    try {
      const result = await register(name, email, password, PRIVACY_NOTICE_VERSION)
      if (!result.success) {
        setError(result.message)
        return
      }

      navigate(result.queued ? '/applicant/registration' : '/applicant/dashboard', {
        replace: true,
        state: result.queued ? { offlineSignupQueued: true } : undefined,
      })
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="login-shell login-page-shell">
      <section className="login-intro">
        <Link className="brand" to="/login">
          <span className="brand-mark" aria-label="WedRings logo">
            <img src={logoImage} alt="WedRings logo" className="brand-logo" />
          </span>
          <span className="brand-name">WEDRINGS</span>
        </Link>
        <div className="intro-content">
          <h1>Your story starts here.</h1>
          <p className="intro-description">Create an applicant account to begin your marriage registration.</p>
        </div>
      </section>

      <section className="login-panel">
        <div className="panel-inner">
          <h2>Create account</h2>
          <p className="form-lead">Register as an applicant to manage your applications. Use an email you can access for password recovery.</p>
          <p className="form-lead">When offline, your account details are stored on this device until they sync. Use a private device.</p>

          <form onSubmit={handleSubmit} className="login-form">
            <label htmlFor="signup-name">Full Name</label>
            <input id="signup-name" type="text" autoComplete="name" minLength={2} maxLength={100} value={name} onChange={(event) => setName(event.target.value)} required />

            <label htmlFor="signup-email">Email Address</label>
            <input id="signup-email" type="text" inputMode="email" autoCapitalize="none" placeholder="you@gmail.com" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} required />

            <label htmlFor="signup-password">Password</label>
            <input id="signup-password" type="password" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} required />

            <label htmlFor="signup-confirm-password">Confirm Password</label>
            <input id="signup-confirm-password" type="password" autoComplete="new-password" minLength={8} maxLength={128} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required />

            <section className="signup-privacy-notice" id="signup-privacy-notice" aria-labelledby="signup-privacy-heading">
              <h3 id="signup-privacy-heading">Data Privacy Notice</h3>
              <p>
                WedRings collects your account details and the information you provide for yourself and your partner,
                which may include names, date and place of birth, citizenship, religion, civil status, addresses,
                contact details, and supporting documents such as birth certificates, CENOMARs, IDs, and payment receipts.
              </p>
              <p>
                This information is used to create and manage your account, process and verify the marriage-license
                application, schedule appointments, send service updates, and meet applicable public-record requirements.
                Access is limited to authorized personnel and service providers supporting these purposes; information
                may also be disclosed when required by law.
              </p>
              <p>
                Records are retained in accordance with applicable government records-retention requirements. For
                privacy questions or requests, contact the Municipal Civil Registrar’s Office, Villaverde. Please
                inform your partner before entering their personal information.
              </p>
              <p>
                <Link to="/privacy-policy">Read the full Data Privacy Notice (draft for review)</Link>
              </p>
            </section>
            <label className="signup-privacy-consent" htmlFor="signup-privacy-consent">
              <input
                id="signup-privacy-consent"
                type="checkbox"
                checked={privacyNoticeAccepted}
                onChange={(event) => setPrivacyNoticeAccepted(event.target.checked)}
                aria-describedby="signup-privacy-notice"
                required
              />
              <span>
                I have read and agree to the Data Privacy Notice and consent to the collection and processing of my
                personal information for the purposes stated above. I will inform my partner before providing their
                information.
              </span>
            </label>

            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" disabled={isSubmitting}>{isSubmitting ? 'Creating account...' : 'Create account'}</button>
          </form>

          <p className="signup-link">Already registered? <Link to="/login">Log in</Link></p>
        </div>
      </section>
    </main>
  )
}
