import './AdminTools.css'
import { useState } from 'react'
import {
  filterReportApplications,
  getApplicationReportDemographics,
  getReportFilterOptions,
} from './reportAnalytics'

const INITIAL_REPORT_FILTERS = {
  ageGroup: 'all',
  citizenship: 'all',
  religion: 'all',
  barangay: 'all',
  status: 'all',
}

function ReportCountList({ rows, emptyMessage, getLabel }) {
  if (rows.length === 0) return <p className="admin-report-empty">{emptyMessage}</p>

  return (
    <ul className="admin-report-count-list">
      {rows.map((row) => (
        <li key={getLabel(row)}>
          <span>{getLabel(row)}</span>
          <strong>{row.count}</strong>
        </li>
      ))}
    </ul>
  )
}

function localDateKey(date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

export function ReportCards({ applications, showDateFilter = false }) {
  const today = new Date()
  const todayKey = localDateKey(today)
  const monthKey = todayKey.slice(0, 7)
  const yearKey = todayKey.slice(0, 4)
  const [selectedMonth, setSelectedMonth] = useState(String(today.getMonth() + 1).padStart(2, '0'))
  const [selectedYear, setSelectedYear] = useState(yearKey)
  const [filters, setFilters] = useState(INITIAL_REPORT_FILTERS)
  const counts = applications.reduce((result, application) => {
    if (!application.createdAt) return result
    const created = new Date(application.createdAt)
    if (Number.isNaN(created.getTime())) return result
    const createdKey = localDateKey(created)
    if (createdKey === todayKey) result.today += 1
    if (createdKey.startsWith(monthKey)) result.month += 1
    if (createdKey.startsWith(yearKey)) result.year += 1
    return result
  }, { today: 0, month: 0, year: 0 })
  const availableYears = [...new Set([
    yearKey,
    ...applications.map((application) => {
      const created = new Date(application.createdAt)
      return Number.isNaN(created.getTime()) ? '' : String(created.getFullYear())
    }).filter(Boolean),
  ])].sort((first, second) => second.localeCompare(first))
  const selectedPeriodApplications = showDateFilter
    ? applications.filter((application) => {
      if (!application.createdAt) return false
      const created = new Date(application.createdAt)
      if (Number.isNaN(created.getTime()) || String(created.getFullYear()) !== selectedYear) return false
      return !selectedMonth || String(created.getMonth() + 1).padStart(2, '0') === selectedMonth
    })
    : []
  const filterOptions = getReportFilterOptions(applications)
  const filteredApplications = filterReportApplications(selectedPeriodApplications, filters)
  const report = getApplicationReportDemographics(filteredApplications)
  const statusCounts = report.statusCounts
  const updateFilter = (filter, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [filter]: value }))
  }

  return (
    <section className="admin-reports" aria-label="Applicant reports">
      <div className="admin-tools-heading"><div><span className="admin-review-kicker">Application activity</span><h2>Applicant reports</h2></div><span>Based on submission date</span></div>
      {showDateFilter ? <>
        <div className="admin-report-date-filter">
          <label htmlFor="admin-report-month">Month</label>
          <select id="admin-report-month" value={selectedMonth} onChange={(event) => setSelectedMonth(event.target.value)}>
            <option value="">All months</option>
            {Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={String(index + 1).padStart(2, '0')}>{new Date(2000, index, 1).toLocaleString(undefined, { month: 'long' })}</option>)}
          </select>
          <label htmlFor="admin-report-year">Year</label>
          <select id="admin-report-year" value={selectedYear} onChange={(event) => setSelectedYear(event.target.value)}>
            {availableYears.map((year) => <option key={year} value={year}>{year}</option>)}
          </select>
        </div>
        <div className="admin-report-filter-grid">
          <label>
            Age group
            <select value={filters.ageGroup} onChange={(event) => updateFilter('ageGroup', event.target.value)}>
              <option value="all">All age groups</option>
              <option value="consent">Parental consent (18–20)</option>
              <option value="advice">Parental advice (21–24)</option>
              <option value="noRequirement">25+ (no parental requirement)</option>
              <option value="under18">Under 18</option>
              <option value="unknown">Unknown age</option>
            </select>
          </label>
          <label>
            Citizenship / marriage
            <select value={filters.citizenship} onChange={(event) => updateFilter('citizenship', event.target.value)}>
              <option value="all">All citizenship groups</option>
              <option value="filipino-filipino">Filipino–Filipino</option>
              <option value="filipino-foreigner">Filipino–Foreigner (mixed)</option>
              <option value="foreigner-foreigner">Foreigner–Foreigner</option>
              <option value="naturalized">Includes naturalized Filipino</option>
              <option value="unspecified">Citizenship unspecified</option>
            </select>
          </label>
          <label>
            Religion
            <select value={filters.religion} onChange={(event) => updateFilter('religion', event.target.value)}>
              <option value="all">All religions</option>
              {filterOptions.religions.map((religion) => <option key={religion} value={religion}>{religion}</option>)}
            </select>
          </label>
          <label>
            Barangay
            <select value={filters.barangay} onChange={(event) => updateFilter('barangay', event.target.value)}>
              <option value="all">All barangays</option>
              {filterOptions.barangays.map((barangay) => <option key={barangay} value={barangay}>{barangay}</option>)}
            </select>
          </label>
          <label>
            Application status
            <select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}>
              <option value="all">All statuses</option>
              <option value="underReview">Under review</option>
              <option value="approved">Approved / verified</option>
              <option value="rejected">Rejected / denied</option>
              <option value="released">License released</option>
            </select>
          </label>
        </div>
        <div className="admin-report-filter-footer">
          <span>Counts update using the selected submission period and filters.</span>
          <button type="button" onClick={() => setFilters(INITIAL_REPORT_FILTERS)}>Clear demographic filters</button>
        </div>
        <div className="admin-report-grid admin-report-period-grid">
          <article><span>Matching applications</span><strong>{filteredApplications.length}</strong><small>selected period and filters</small></article>
          <article><span>Under review</span><strong>{statusCounts.underReview}</strong><small>applications</small></article>
          <article><span>Approved / verified</span><strong>{statusCounts.approved}</strong><small>includes released licenses</small></article>
          <article><span>Rejected / denied</span><strong>{statusCounts.rejected}</strong><small>applications</small></article>
          <article><span>Licenses released</span><strong>{statusCounts.released}</strong><small>applications</small></article>
        </div>
        <div className="admin-report-breakdown-grid">
          <section className="admin-report-breakdown" aria-labelledby="admin-report-age-title">
            <h3 id="admin-report-age-title">Age &amp; parental requirement</h3>
            <ReportCountList
              rows={[
                { label: 'Parental consent (ages 18–20)', count: report.ageGroupCounts.consent },
                { label: 'Parental advice (ages 21–24)', count: report.ageGroupCounts.advice },
                { label: 'Age 25+ (no parental requirement)', count: report.ageGroupCounts.noRequirement },
                { label: 'Under 18', count: report.ageGroupCounts.under18 },
                { label: 'Unknown age', count: report.ageGroupCounts.unknown },
              ]}
              getLabel={(row) => row.label}
              emptyMessage="No applicant age data for these filters."
            />
            <h4>Applicants by exact age</h4>
            <ReportCountList
              rows={report.ages}
              getLabel={(row) => `Age ${row.age}`}
              emptyMessage="No valid birth dates for these filters."
            />
          </section>

          <section className="admin-report-breakdown" aria-labelledby="admin-report-citizenship-title">
            <h3 id="admin-report-citizenship-title">Citizenship &amp; mixed marriages</h3>
            <ReportCountList
              rows={[
                { label: 'Filipino–Filipino', count: report.citizenshipCounts['filipino-filipino'] },
                { label: 'Filipino–Foreigner (mixed)', count: report.citizenshipCounts['filipino-foreigner'] },
                { label: 'Foreigner–Foreigner', count: report.citizenshipCounts['foreigner-foreigner'] },
                { label: 'Citizenship unspecified', count: report.citizenshipCounts.unspecified },
                { label: 'Applications with naturalized Filipino', count: report.applicationsWithNaturalizedApplicant },
                { label: 'Naturalized Filipino applicants', count: report.naturalizedApplicants },
              ]}
              getLabel={(row) => row.label}
              emptyMessage="No citizenship data for these filters."
            />
          </section>

          <section className="admin-report-breakdown" aria-labelledby="admin-report-religion-title">
            <h3 id="admin-report-religion-title">Religion</h3>
            <p>Applicant counts (groom and bride counted separately).</p>
            <ReportCountList
              rows={report.religions}
              getLabel={(row) => row.label}
              emptyMessage="No religion data for these filters."
            />
          </section>

          <section className="admin-report-breakdown" aria-labelledby="admin-report-barangay-title">
            <h3 id="admin-report-barangay-title">Barangay</h3>
            <p>Applicant residence counts (groom and bride counted separately).</p>
            <ReportCountList
              rows={report.barangays}
              getLabel={(row) => row.label}
              emptyMessage="No barangay data for these filters."
            />
          </section>
        </div>
      </> : <div className="admin-report-grid">
        <article><span>Today</span><strong>{counts.today}</strong><small>applications submitted</small></article>
        <article><span>This month</span><strong>{counts.month}</strong><small>applications submitted</small></article>
        <article><span>This year</span><strong>{counts.year}</strong><small>applications submitted</small></article>
      </div>}
    </section>
  )
}

