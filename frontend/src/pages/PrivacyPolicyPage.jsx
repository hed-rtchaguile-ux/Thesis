import { Link } from 'react-router-dom'
import logoImage from '../assets/wedrings-mark-small.png'
import './PrivacyPolicyPage.css'

export default function PrivacyPolicyPage() {
  return (
    <main className="privacy-policy-page">
      <header className="privacy-policy-header">
        <Link className="privacy-policy-brand" to="/login">
          <img src={logoImage} alt="" />
          <span>WEDRINGS</span>
        </Link>
      </header>

      <article className="privacy-policy-card">
        <p className="privacy-policy-draft" role="note">
          DRAFT - FOR OFFICIAL REVIEW ONLY. This notice is not approved as the
          final privacy policy. Confirm the official privacy contact and records
          retention requirements with the Municipal Civil Registrar before use.
        </p>

        <h1>WedRings Data Privacy Notice</h1>
        <p>
          WedRings collects account details and information provided for the
          applicant and their partner. This may include names, dates and places
          of birth, citizenship, religion, civil status, addresses, contact
          details, and supporting documents such as birth certificates,
          CENOMARs, IDs, and payment receipts.
        </p>

        <h2>How information is used</h2>
        <p>
          Information is used to create and manage accounts, process and verify
          marriage-license applications, schedule appointments, send service
          updates, and meet applicable public-record requirements. Applicants
          should inform their partner before entering the partner&apos;s personal
          information.
        </p>

        <h2>Access and service providers</h2>
        <p>
          Access is limited to authorized personnel and service providers
          supporting these purposes. Information may also be disclosed when
          required by law.
        </p>

        <h2>Encrypted database backups</h2>
        <p>
          When Google Drive backups are enabled, WedRings stores encrypted
          database backup files in a dedicated application folder. The backend
          encrypts backup files before upload. The Google Drive connection uses
          limited file access for files created by WedRings; it does not request
          access to all files in the authorized account. Backups are retained
          for up to seven days and then removed by the backup schedule.
        </p>

        <h2>Retention</h2>
        <p>
          Application records are retained in accordance with applicable
          government records-retention requirements. The specific retention
          schedule must be confirmed by the Municipal Civil Registrar before
          this draft is approved.
        </p>

        <h2>Privacy questions and requests</h2>
        <p>
          For privacy questions or requests, contact the Municipal Civil
          Registrar&apos;s Office, Villaverde. The office must confirm the official
          contact details before this draft is used as the final policy.
        </p>

        <footer className="privacy-policy-footer">
          <Link to="/register">Back to registration</Link>
        </footer>
      </article>
    </main>
  )
}
