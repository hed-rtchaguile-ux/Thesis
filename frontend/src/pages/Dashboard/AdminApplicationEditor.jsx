import { useState } from 'react'
import { apiFetch } from '../auth'

const citizenshipOptions = [
  'Filipino',
  'American',
  'Australian',
  'British',
  'Canadian',
  'Chinese',
  'French',
  'German',
  'Indian',
  'Indonesian',
  'Italian',
  'Japanese',
  'Korean',
  'Malaysian',
  'Singaporean',
  'Spanish',
  'Thai',
  'Vietnamese',
]

const editorSections = [
  { title: 'Name', matches: (key) => /^(FirstName|MiddleName|LastName|Suffix|FullName)$/.test(key) },
  { title: 'Birth details', matches: (key) => /^(Dob|DobDay|DobMonth|DobYear|Gender|BirthPlace.*|PlaceOfBirth)$/.test(key) },
  { title: 'Residence & contact', matches: (key) => /^(Citizenship|Religion|CivilStatus|Mobile|Email|Residence.*)$/.test(key) },
  { title: 'Marital history', matches: (key) => /^(PreviouslyMarried|Dissolution.*|DegreeRelationship|DateOfMarriage)$/.test(key) },
  { title: "Father's details", matches: (key) => key.startsWith('Father') },
  { title: "Mother's details", matches: (key) => key.startsWith('Mother') },
  { title: 'Person who gave advice', matches: (key) => key.startsWith('Advisor') },
  { title: 'Other information', matches: () => true },
]

function getApplicantFields(application) {
  const data = application.applicationData && typeof application.applicationData === 'object'
    ? application.applicationData
    : {}
  const fields = Object.fromEntries(Object.entries(data).filter(([key, value]) => (
    /^(groom|bride)[A-Za-z0-9]*$/.test(key)
    && ['string', 'number', 'boolean'].includes(typeof value)
  )).map(([key, value]) => [key, String(value)]))

  for (const person of ['groom', 'bride']) {
    const rootFields = {
      [`${person}FullName`]: application[`${person}FullName`],
      [`${person}Dob`]: application[`${person}Dob`],
      [`${person}Gender`]: application[`${person}Gender`],
      [`${person}CivilStatus`]: application[`${person}CivilStatus`],
      [`${person}Mobile`]: application[`${person}Mobile`],
      [`${person}Email`]: application[`${person}Email`],
    }
    Object.entries(rootFields).forEach(([key, value]) => {
      if ((!fields[key] || !fields[key].trim()) && value) fields[key] = String(value)
    })

    const hasNameParts = [`${person}FirstName`, `${person}LastName`]
      .some((key) => fields[key]?.trim())
    const hasDateParts = [`${person}DobDay`, `${person}DobMonth`, `${person}DobYear`]
      .some((key) => fields[key]?.trim())
    if (hasNameParts) delete fields[`${person}FullName`]
    if (hasDateParts) delete fields[`${person}Dob`]
    if (`${person}Age` in fields) delete fields[`${person}Age`]
    if ([`${person}ResidenceHouseNo`, `${person}ResidenceStreet`].some((key) => fields[key]?.trim())) {
      delete fields[`${person}Residence`]
    }
    if ([`${person}BirthPlaceCity`, `${person}BirthPlaceProvince`].some((key) => fields[key]?.trim())) {
      delete fields[`${person}PlaceOfBirth`]
    }
  }

  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value.trim() !== ''))
}

function formatFieldLabel(key) {
  return key.replace(/^(groom|bride)/, '$1 ')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/^./, (letter) => letter.toUpperCase())
}

function getSectionFields(fields, person, section) {
  const remainingFields = fields.filter((key) => !editorSections
    .slice(0, editorSections.indexOf(section))
    .some((previousSection) => previousSection.matches(key)))
  return remainingFields.filter((key) => section.matches(key))
    .map((key) => [key, key.replace(new RegExp(`^${person}`, 'i'), '')])
}

function getFieldOptions(key) {
  const suffix = key.replace(/^(groom|bride)/, '')
  if (suffix === 'Suffix') return ['Jr.', 'Sr.', 'II', 'III']
  if (suffix === 'Gender') return ['Male', 'Female']
  if (suffix === 'CivilStatus') return ['Single', 'Divorced', 'Widowed', 'Separated']
  if (suffix === 'PreviouslyMarried') return ['Yes', 'No']
  if (suffix === 'DissolutionMethod') return ['Death of spouse', 'Divorce', 'Annulment', 'Legal separation', 'Other']
  if (suffix === 'Citizenship') return citizenshipOptions
  return null
}

export default function AdminApplicationEditor({ application, onSaved }) {
  const [values, setValues] = useState(() => getApplicantFields(application))
  const [isEditing, setIsEditing] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')

  async function saveApplicantInformation(event) {
    event.preventDefault()
    setIsSaving(true)
    setError('')
    try {
      const response = await apiFetch(`/api/applications/${application._id}/admin-information`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationData: values }),
      })
      const result = await response.json()
      if (!response.ok) throw new Error(result.message || 'Unable to save applicant information.')
      setValues(getApplicantFields(result))
      setIsEditing(false)
      onSaved(result)
    } catch (saveError) {
      setError(saveError.message || 'Unable to save applicant information.')
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <details className="admin-application-editor" onToggle={(event) => {
      if (event.currentTarget.open) setValues(getApplicantFields(application))
    }}>
      <summary>Edit applicant information</summary>
      {isEditing ? (
        <form className="admin-application-editor-form" onSubmit={saveApplicantInformation}>
          {Object.keys(values).length === 0 && <p>No applicant information was provided to edit.</p>}
          {['groom', 'bride'].map((person) => {
            const personFields = Object.keys(values).filter((key) => key.startsWith(person))
            if (personFields.length === 0) return null

            return (
              <details className="admin-application-editor-person" key={person}>
                <summary>{person === 'groom' ? 'Groom information' : 'Bride information'}</summary>
                {editorSections.map((section) => {
                  const sectionFields = getSectionFields(personFields, person, section)
                  if (sectionFields.length === 0) return null

                  return (
                    <details className="admin-application-editor-section" key={section.title}>
                      <summary>{section.title}</summary>
                      <div className="admin-application-editor-fields">
                        {sectionFields.map(([key, fieldName]) => {
                          const value = values[key]
                          const options = getFieldOptions(key)
                          const choices = options && value && !options.includes(value)
                            ? [...options, value]
                            : options
                          return (
                            <label key={key}>
                              {formatFieldLabel(fieldName)}
                              {choices ? (
                                <select
                                  value={value}
                                  onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                                >
                                  <option value="">Select</option>
                                  {choices.map((option) => <option key={option} value={option}>{option}</option>)}
                                </select>
                              ) : fieldName.endsWith('Declaration') ? (
                                <textarea
                                  rows="3"
                                  value={value}
                                  onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                                />
                              ) : (
                                <input
                                  type="text"
                                  value={value}
                                  onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
                                />
                              )}
                            </label>
                          )
                        })}
                      </div>
                    </details>
                  )
                })}
              </details>
            )
          })}
          <div className="admin-application-editor-actions">
            <button type="button" className="admin-details-button" onClick={() => {
              setValues(getApplicantFields(application))
              setError('')
              setIsEditing(false)
            }}>Cancel</button>
            <button type="submit" className="admin-document-accept" disabled={isSaving || Object.keys(values).length === 0}>
              {isSaving ? 'Saving...' : 'Save applicant information'}
            </button>
          </div>
          {error && <p className="admin-appointment-error" role="alert">{error}</p>}
        </form>
      ) : (
        <button type="button" className="admin-details-button" onClick={() => setIsEditing(true)}>
          Edit information
        </button>
      )}
    </details>
  )
}
