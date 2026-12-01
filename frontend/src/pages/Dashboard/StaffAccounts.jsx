import { useCallback, useEffect, useState } from 'react'
import { apiFetch } from '../auth'
import { parseApiResponse } from '../../apiResponse'

async function getResponseMessage(response, fallback) {
  const result = await parseApiResponse(response)
  if (!response.ok) throw new Error(result.message || fallback)
  return result
}

export default function StaffAccounts() {
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const activeCount = accounts.filter((account) => account.isActive !== false).length

  const loadAccounts = useCallback(async () => {
    try {
      const response = await apiFetch('/api/admin/staff-accounts')
      const result = await getResponseMessage(response, 'Unable to load staff accounts.')
      if (!Array.isArray(result)) throw new Error('The staff account response is invalid.')
      setAccounts(result)
      setError('')
    } catch (loadError) {
      setError(loadError.message || 'Unable to load staff accounts.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let active = true
    apiFetch('/api/admin/staff-accounts')
      .then((response) => getResponseMessage(response, 'Unable to load staff accounts.'))
      .then((result) => {
        if (!Array.isArray(result)) throw new Error('The staff account response is invalid.')
        if (active) {
          setAccounts(result)
          setError('')
        }
      })
      .catch((loadError) => {
        if (active) setError(loadError.message || 'Unable to load staff accounts.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  async function createStaffAccount(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    setSuccess('')
    try {
      const response = await apiFetch('/api/admin/staff-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password }),
      })
      await getResponseMessage(response, 'Unable to create the staff account.')
      setName('')
      setEmail('')
      setPassword('')
      setSuccess('Regular Admin account created. Share its initial password securely with the staff member.')
      await loadAccounts()
    } catch (createError) {
      setError(createError.message || 'Unable to create the staff account.')
    } finally {
      setSaving(false)
    }
  }

  async function updateAccountAccess(account) {
    const isActive = account.isActive === false
    const action = isActive ? 'reactivate' : 'deactivate'
    if (!window.confirm(`Are you sure you want to ${action} ${account.name}'s Regular Admin access?`)) return

    setError('')
    setSuccess('')
    try {
      const response = await apiFetch(`/api/admin/staff-accounts/${account._id}/access`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive }),
      })
      await getResponseMessage(response, 'Unable to update staff access.')
      setSuccess(`Regular Admin access ${isActive ? 'reactivated' : 'deactivated'} for ${account.name}.`)
      await loadAccounts()
    } catch (accessError) {
      setError(accessError.message || 'Unable to update staff access.')
    }
  }

  function refreshAccounts() {
    setLoading(true)
    void loadAccounts()
  }

  return (
    <section className="staff-account-panel" aria-label="Staff account management">
      <div className="staff-account-role-summary">
        <article>
          <span className="staff-account-role-label">Office lead</span>
          <h3>Super Admin</h3>
          <p>Municipal Civil Registrar/Attorney. Creates staff accounts, reviews staff audit logs, and makes final application decisions.</p>
        </article>
        <article>
          <span className="staff-account-role-label">Staffing target: 3</span>
          <h3>Regular Admins</h3>
          <p>Staff review submitted documents and applications, issue initial decisions, and manage assigned appointment tasks.</p>
          <strong>{activeCount} active · {accounts.length} total</strong>
        </article>
      </div>

      <div className="staff-account-section">
        <div className="staff-account-heading">
          <div>
            <h3>Create a Regular Admin account</h3>
            <p>New staff accounts receive the fixed Regular Admin role. Three accounts is the staffing target, not a system limit.</p>
          </div>
        </div>
        <form className="staff-account-form" onSubmit={(event) => void createStaffAccount(event)}>
          <label>
            Staff name
            <input value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={100} autoComplete="name" required />
          </label>
          <label>
            Staff email
            <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} autoComplete="email" required />
          </label>
          <label>
            Initial password
            <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} maxLength={128} autoComplete="new-password" required />
            <small>Use 12–128 characters. Share it with the staff member through a secure channel.</small>
          </label>
          <button type="submit" disabled={saving}>{saving ? 'Creating account…' : 'Create Regular Admin'}</button>
        </form>
      </div>

      {error && <p className="staff-account-message is-error" role="alert">{error}</p>}
      {success && <p className="staff-account-message is-success" role="status">{success}</p>}

      <div className="staff-account-section">
        <div className="staff-account-heading">
          <div><h3>Regular Admin staff</h3><p>Deactivating an account revokes access without deleting its audit history.</p></div>
          <button type="button" className="admin-details-button" onClick={refreshAccounts} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
        </div>
        {loading ? <p className="admin-empty-state">Loading staff accounts…</p>
          : accounts.length === 0 ? <p className="admin-empty-state">No Regular Admin accounts have been created.</p>
            : <div className="staff-account-list">
              {accounts.map((account) => (
                <article className="staff-account-row" key={account._id}>
                  <div>
                    <strong>{account.name}</strong>
                    <span>{account.email}</span>
                    <small>Created {account.createdAt ? new Date(account.createdAt).toLocaleDateString() : 'date unavailable'}</small>
                  </div>
                  <span className={`staff-account-status${account.isActive === false ? ' is-inactive' : ''}`}>
                    {account.isActive === false ? 'Inactive' : 'Active · Regular Admin'}
                  </span>
                  <button type="button" className={account.isActive === false ? 'admin-verify-button' : 'admin-reject-button'} onClick={() => void updateAccountAccess(account)}>
                    {account.isActive === false ? 'Reactivate' : 'Deactivate'}
                  </button>
                </article>
              ))}
            </div>}
      </div>
    </section>
  )
}
