import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../auth'
import { getApiErrorMessage, parseApiResponse } from '../../apiResponse'
import './BackupRecovery.css'

const MAX_DATABASE_BACKUP_BYTES = 100 * 1024 * 1024

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return 'Size unavailable'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown date' : date.toLocaleString()
}

async function requestBackups() {
  const response = await apiFetch('/api/admin/database-backups')
  if (!response.ok) throw new Error(await getApiErrorMessage(response, 'Unable to load cloud backups.'))
  const result = await parseApiResponse(response)
  if (!Array.isArray(result.backups)) throw new Error('The cloud backup list response is invalid.')
  return result
}

export default function BackupRecovery() {
  const [backupData, setBackupData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [working, setWorking] = useState(false)
  const [activeDownloadId, setActiveDownloadId] = useState('')
  const [selectedFile, setSelectedFile] = useState(null)
  const [restorePhrase, setRestorePhrase] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const loadBackups = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setBackupData(await requestBackups())
    } catch (loadError) {
      setError(loadError.message || 'Unable to load cloud backups.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    requestBackups()
      .then((result) => {
        if (active) setBackupData(result)
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || 'Unable to load cloud backups.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function createBackup() {
    setWorking(true)
    setError('')
    setMessage('')
    try {
      const response = await apiFetch('/api/admin/database-backups', { method: 'POST' })
      if (!response.ok) throw new Error(await getApiErrorMessage(response, 'Unable to create a cloud backup.'))
      const result = await parseApiResponse(response)
      setMessage(`Encrypted cloud backup created (${formatBytes(result.backup?.size)}).`)
      await loadBackups()
    } catch (actionError) {
      setError(actionError.message || 'Unable to create a cloud backup.')
    } finally {
      setWorking(false)
    }
  }

  async function downloadBackup(backupId, fileName) {
    setActiveDownloadId(backupId)
    setError('')
    setMessage('')
    try {
      const response = await apiFetch(`/api/admin/database-backups/${encodeURIComponent(backupId)}/download`)
      if (!response.ok) throw new Error(await getApiErrorMessage(response, 'Unable to download this cloud backup.'))
      const backupFile = await response.blob()
      if (!backupFile.size) throw new Error('The cloud backup file is empty.')
      const downloadUrl = window.URL.createObjectURL(backupFile)
      const link = document.createElement('a')
      link.href = downloadUrl
      link.download = fileName || backupId
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.setTimeout(() => window.URL.revokeObjectURL(downloadUrl), 1000)
      setMessage('Encrypted backup downloaded. Store it somewhere secure.')
    } catch (downloadError) {
      setError(downloadError.message || 'Unable to download this cloud backup.')
    } finally {
      setActiveDownloadId('')
    }
  }

  async function restoreBackup() {
    if (!selectedFile || restorePhrase !== 'RESTORE') return
    if (selectedFile.size > MAX_DATABASE_BACKUP_BYTES) {
      setError('Database backup files must be 100 MB or smaller.')
      return
    }
    const confirmed = window.confirm(
      `Restore "${selectedFile.name}" to the connected database? This replaces the collections in the backup; changes made after that backup may be lost.`,
    )
    if (!confirmed) return

    setWorking(true)
    setError('')
    setMessage('')
    try {
      const response = await apiFetch('/api/admin/database-restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: await selectedFile.text(),
      })
      if (!response.ok) throw new Error(await getApiErrorMessage(response, 'Unable to restore the database backup.'))
      const result = await parseApiResponse(response)
      setMessage(`Database restored successfully (${result.recordCount} records). Reload the page to refresh the dashboard.`)
      setSelectedFile(null)
      setRestorePhrase('')
      await loadBackups()
    } catch (restoreError) {
      setError(restoreError.message || 'Unable to restore the database backup.')
    } finally {
      setWorking(false)
    }
  }

  return (
    <section className="backup-recovery" aria-labelledby="backup-recovery-title">
      <header className="backup-recovery-heading">
        <div>
          <span className="admin-review-kicker">Super Admin controls</span>
          <h2 id="backup-recovery-title">Backup &amp; Recovery</h2>
          <p>
            {backupData?.storageProvider === 'google-drive'
              ? 'Encrypted database backups are stored in the configured Google Drive account. Google Drive for desktop can sync the folder to an authorized office computer.'
              : 'Encrypted database backups are stored separately from MongoDB and can be downloaded to a secure device.'}
          </p>
        </div>
        <button
          type="button"
          className="backup-create-button"
          onClick={() => void createBackup()}
          disabled={working || loading || !backupData?.automaticEnabled}
        >
          {working ? 'Working...' : 'Create backup now'}
        </button>
      </header>

      {error && <p className="backup-feedback error" role="alert">{error}</p>}
      {message && <p className="backup-feedback" role="status">{message}</p>}
      {backupData && !backupData.automaticEnabled && (
        <p className="backup-feedback error" role="alert">
          Automatic backups are disabled. Configure the selected cloud storage and encryption key in the backend environment.
        </p>
      )}

      <div className="backup-schedule-card">
        <div><span>Automatic schedule</span><strong>{backupData?.automaticEnabled ? 'Weekly' : 'Unavailable'}</strong></div>
        <div><span>Cloud retention</span><strong>{backupData?.automaticEnabled ? `${backupData.retentionDays} days` : 'Unavailable'}</strong></div>
        <div><span>Next backup due (checked hourly)</span><strong>{backupData?.nextBackupAt ? formatDate(backupData.nextBackupAt) : 'Unavailable'}</strong></div>
      </div>

      <section className="backup-list-section" aria-labelledby="backup-list-title">
        <div className="backup-section-heading">
          <div><h3 id="backup-list-title">Cloud backups</h3><p>Download a copy to an encrypted, access-controlled device.</p></div>
          <button type="button" className="backup-refresh-button" onClick={() => void loadBackups()} disabled={loading || working}>
            {loading ? 'Loading...' : 'Refresh'}
          </button>
        </div>
        {loading ? <p className="backup-empty-state">Loading cloud backups...</p>
          : backupData?.backups.length
            ? <ul className="backup-list">
              {backupData.backups.map((backup) => (
                <li key={backup.backupId}>
                  <div>
                    <strong>{formatDate(backup.createdAt)}</strong>
                    <span>{formatBytes(backup.size)} · Encrypted backup</span>
                  </div>
                  <button
                    type="button"
                    className="backup-download-button"
                    onClick={() => void downloadBackup(backup.backupId, backup.fileName)}
                    disabled={working || Boolean(activeDownloadId)}
                  >
                    {activeDownloadId === backup.backupId ? 'Downloading...' : 'Download'}
                  </button>
                </li>
              ))}
            </ul>
            : backupData
              ? <p className="backup-empty-state">No cloud backups are available yet. The first automatic backup runs when the backend starts with backup storage configured.</p>
              : null}
      </section>

      <section className="backup-restore-section" aria-labelledby="backup-restore-title">
        <div><h3 id="backup-restore-title">Restore from this device</h3>
          <p>Upload an encrypted backup previously downloaded from WedRings. Restoring replaces the matching database collections.</p>
        </div>
        <label className="backup-file-field">
          <span>Backup file (.wrbackup)</span>
          <input
            type="file"
            accept=".wrbackup,.json,application/json"
            disabled={working}
            onChange={(event) => {
              const file = event.target.files?.[0] || null
              event.target.value = ''
              setSelectedFile(file)
              setRestorePhrase('')
              setError('')
              setMessage('')
            }}
          />
        </label>
        {selectedFile && <>
          <p className="backup-selected-file">{selectedFile.name} · {formatBytes(selectedFile.size)}</p>
          <label className="backup-confirm-field">
            Type <strong>RESTORE</strong> to confirm replacing live database data
            <input value={restorePhrase} onChange={(event) => setRestorePhrase(event.target.value)} autoComplete="off" spellCheck="false" />
          </label>
          <button
            type="button"
            className="backup-restore-button"
            onClick={() => void restoreBackup()}
            disabled={working || restorePhrase !== 'RESTORE'}
          >
            {working ? 'Restoring...' : 'Restore database'}
          </button>
        </>}
        <p className="backup-security-note">
          Backups are encrypted with AES-256-GCM before upload. Keep the backend encryption key secure and unchanged;
          losing it makes these backup files unrecoverable. Cloud storage also uses server-side encryption.
        </p>
      </section>
    </section>
  )
}
