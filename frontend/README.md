# React + Vite

## Staff roles and approvals

The staff model uses one Super Admin role for the Municipal Civil
Registrar/Attorney and a staffing target of three Regular Admin accounts.
Three is a staffing target, not a technical account limit. Only a Super Admin
can create or deactivate Regular Admin accounts, assign the fixed Regular
Admin role, and view staff audit logs. Staff account passwords must be shared
securely; password values are never written to audit logs.

Regular Admin staff check submitted applications and documents, accept or
reject documents, and approve or reject the initial application review (with
correction instructions when needed). An initial approval is allowed only
after every submitted document has been accepted. It forwards the application
to the Super Admin. The Super Admin alone can give the final approval or
rejection. Initial review decisions,
final decisions, and staff account changes are audited.

## Applicant account privacy consent

Applicant signup requires acceptance of the Data Privacy Notice before account
creation. The accepted notice version and server-recorded consent time are
stored with the applicant account. Offline signup queues the same consent
metadata and records it when the registration reaches the server. Confirm the
notice's official privacy contact and retention wording with the Municipal
Civil Registrar before treating it as final legal text.
The public `/privacy-policy` route is a draft for official review and must not
be submitted to Google as the final policy until that review is complete.

## Super Admin backup and recovery

The Super Admin Backup & Recovery page stores encrypted database snapshots in
the configured private cloud storage: S3-compatible storage by default, or a
Google Drive account when `BACKUP_STORAGE_PROVIDER=google-drive`. The running
backend checks hourly and creates a snapshot at startup when none exists, then
weekly; cloud backups older than seven days are removed. Super Admins can
download a cloud copy to a local device or upload a downloaded backup to
restore the database.
Encrypted backups include password hashes so accounts can be recovered after
data loss; plaintext passwords and password-reset tokens are excluded.

Configure a stable, secret `BACKUP_ENCRYPTION_KEY` on the backend host. The
key must be a base64-encoded 32-byte value and must be preserved; losing it
makes encrypted backups unrecoverable. For S3, configure
`BACKUP_S3_BUCKET` and `BACKUP_S3_REGION`, and grant the backend limited
permissions to the private bucket. To use Google Drive, set
`BACKUP_STORAGE_PROVIDER=google-drive`. The backend uses OAuth for one Google
account and requests the limited `drive.file` scope. It creates a dedicated
`WedRings Database Backups` folder in that account's My Drive; no folder ID is
needed. This is a new app-owned folder, not an existing manually created folder.
Backups are encrypted by the backend before upload. The current backup upload
restore limit is 100 MB.

Google Drive setup:

1. In Google Cloud Console, create/select a project and enable the Google Drive
   API. Configure the OAuth consent screen for the Google account that will own
   the backups. Publish the consent screen to Production before relying on
   scheduled backups; refresh tokens for apps left in Testing can expire after
   seven days.
2. Create an OAuth client ID for a Web application and add
   `https://developers.google.com/oauthplayground` as an authorized redirect URI.
3. In Google OAuth Playground, open settings, enable **Use your own OAuth
   credentials**, and enter the OAuth client ID and secret. Request the scope
   `https://www.googleapis.com/auth/drive.file`, authorize with the intended
   WedRings Google account, and exchange the authorization code for tokens.
   Keep the refresh token private.
4. Configure `BACKUP_STORAGE_PROVIDER=google-drive`,
   `GOOGLE_DRIVE_CLIENT_ID`, `GOOGLE_DRIVE_CLIENT_SECRET`,
   `GOOGLE_DRIVE_REFRESH_TOKEN`, and `BACKUP_ENCRYPTION_KEY` in the backend
   host's environment settings. Store the client secret, refresh token, and
   encryption key as secrets. Never put them in Git, Vercel frontend variables,
   or chat.
5. After the first backup operation creates the folder, optionally share
   `WedRings Database Backups` with the WedRingsVilla account as Editor. To keep
   a local office copy in sync, install Google Drive for desktop on an
   authorized office computer, sign in with the same Google account that
   authorized OAuth, and make the backup folder available offline. The website
   cannot silently download files to a user's computer by itself.

The OAuth grant is limited to Drive files created by this application. The
backend only creates, lists, downloads, and removes encrypted backup files in
its app-owned folder. If the Google account's OAuth consent screen is left in
Testing, its refresh token can expire after seven days and scheduled backups
will stop until authorization is renewed.

## Offline applicant workflow

The installed PWA lets applicants complete the application form, attach PDF
documents, and submit while offline. The form draft and queued submission,
including its documents, are saved in IndexedDB. The app retries the queue
when the connection returns while the app is open, and when the app is opened
again online. The UI only reports an application as submitted after the
server confirms it.

Offline sign-in is available only for an account previously used on that
device (including an account registered offline there). New offline
registrations and application documents remain on that device until sync;
use a private device and do not clear browser storage before sync completes.
Appointment dates and times can be selected offline, but slot capacity and
office holidays are confirmed by the server during sync. If the selected slot
is no longer available, update the saved application and submit it again.
Database browsing, password recovery/changes, and server-generated downloads
still require an internet connection.

## Returning applicants

Applicants can search their own previous applications by name from the
registration form. The lookup is restricted to the signed-in account and
returns only personal, birth, contact, and parents' name fields for
autofill; uploaded documents are not included.

## Address ZIP-code autofill

The applicant, parents, and adviser address sections accept four-digit
Philippine ZIP codes. A unique match fills the country, province, and
municipality; when a code maps to multiple municipalities, the applicant
chooses the correct one. Foreign postal codes are entered manually.

## Marriage-age validation

The date-of-birth picker limits the latest selectable birth date to the
applicant's 18th-birthday cutoff. Both the form and application API reject
applicants younger than 18.

CEDULA is optional; the government-issued valid ID remains required.

Parental documents are based on the applicant's current age calculated from
their date of birth: ages 18–20 require parental consent, ages 21–24 require
parental advice, and applicants aged 25 or older do not require either.

Civil-status choices are Single, Widowed, and Annulled. Divorced is available
only when the applicant's citizenship is non-Filipino. Naturalized Filipino
and Dual Citizen applicants follow Filipino civil-status rules and must upload
proof of Philippine citizenship.

Religion / Religious Sect provides common suggestions (including Catholic,
Christian, Iglesia ni Cristo, Islam, Buddhist, and Hindu) while allowing
applicants to enter another answer. When it contains Muslim or Islam, the form
advises the applicant to contact the Municipal Civil Registrar about
case-specific requirements under Muslim Personal Laws (Sharia).

## Marriage license validity

The application review form and applicant portal remind applicants that a
Marriage License is valid for 120 days from its release date. If it expires,
the couple must start the application process again from the beginning.

Selecting Widowed automatically records a prior marriage ended by the
spouse's death. The form asks for the place and date of death and requires the
deceased spouse's death certificate.

## Parent status and guardian documents

For both the groom and bride, the form asks whether the father and mother are
alive. Parent details are shown only for a parent marked alive; marking a
parent deceased hides and clears that parent's details. If both parents are
deceased and the applicant is age 18–24, the nearest-of-kin/guardian consent or
advice and an affidavit are required with the application.

## Appointment calendar

Applicants choose from hourly appointment slots between 8:00 AM and 4:00 PM.
Each slot allows up to five bookings. The calendar blocks dates less than
three calendar days away, weekends, Philippine fixed-date national holidays,
and dates at capacity. The server enforces the same rules during submission
and uses atomic slot keys to prevent concurrent overbooking.

Admins can review monthly slot counts and open an applicant by the
date-wide `MMDDYY-01` reference shown on the calendar. Add movable or
year-specific special holidays in the Appointments page so they are blocked
for applicants.

## Appointment email notifications

Application-received and status emails include the selected or assigned
appointment date, time, and office. Counseling schedule and reminder emails
include their scheduled date, time, and office. If a counseling time has not
yet been assigned, the email states that the office will confirm it.

## Applicant review notifications

Receipt uploads appear in the applicant dashboard and inbox, and send an
email confirmation when email delivery is configured. Changed document review
results (accepted or needs redo), application decisions, and appointment
updates are shown in the applicant account and emailed where applicable. The
dashboard and inbox refresh automatically while open. Email delivery requires
the backend's Brevo or SMTP settings; in-app notifications do not depend on
email configuration.

## PDF-only document uploads

Application documents, payment receipts, and replacement uploads accept PDF
files only. Each application PDF can be up to 20 MB, with a 50 MB total limit;
payment receipts can be up to 5 MB. Applicants pay over the counter at the
Municipal Treasurer's Office.
The couple photo for the 10-day Marriage Banns public notice is required and
must be uploaded as a PDF containing the photo.

## Deploying to Vercel

Deploy the repository root as the Vercel project root. Vercel detects the Vite
frontend and Express backend as two services in one deployment. The backend
serves `/api/*`; the frontend handles the remaining routes. Vercel Services is
currently a Beta feature.

For isolated preview testing, deploy a separate backend against a staging
MongoDB database and staging backup storage. Set `VITE_API_BASE_URL` only in
the Vercel Preview environment to the staging backend origin, and set that
backend's `FRONTEND_URL` to the stable Vercel preview origin. Leave the
Production frontend's `VITE_API_BASE_URL` unset so its existing `/api` rewrite
remains in effect. Configure the staging backend's `MONGODB_URI` and a
separate `BACKUP_ENCRYPTION_KEY`. To use Google Drive for staging, set
`BACKUP_STORAGE_PROVIDER=google-drive` and configure the Google Drive
OAuth variables above with an account and app-owned folder dedicated to
staging. Never reuse the production database, Google account, or encryption key
for preview tests.

Configure these environment variables in the Vercel project for Production:

- `MONGODB_URI`
- `APP_AUTH_TOKEN_SECRET`
- `BREVO_API_KEY`
- `SENDER_NAME`
- `SENDER_EMAIL` (must be verified in Brevo)

Use the Brevo API key, not the SMTP key, for `BREVO_API_KEY`. Redeploy after
changing environment variables. Keep credentials out of Git and frontend
variables.

## Public Access

The current temporary public link is:

https://little-bobcats-shout.loca.lt

If LocalTunnel displays a safety page, enter this IP address:

49.150.198.238

The link is available only while the frontend, backend, and LocalTunnel terminals are running. The URL may change when the tunnel is restarted.

Start the services from the project root:

```powershell
cd Thesis\backend
npm.cmd start

cd ..\frontend
npm.cmd run dev -- --port 5174
npx.cmd --yes localtunnel --port 5174
```

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.
