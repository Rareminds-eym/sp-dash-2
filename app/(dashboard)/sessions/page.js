'use client'

import { useCallback, useEffect, useState } from 'react'
import { Video, Plus, RefreshCw, Play, Users } from 'lucide-react'

const CONNECT_API_BASE = '/api/connect'

async function callConnectApi(path, options = {}) {
  const res = await fetch(`${CONNECT_API_BASE}${path}`, {
    credentials: 'include',
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json || json.success === false) {
    const errMsg = json?.error?.message || (typeof json?.error === 'string' ? json.error : null)
    throw new Error(errMsg || `Request failed (${res.status})`)
  }
  return json.data
}

const AUDIENCE_TYPES = [
  { actor: 'SCH', label: 'School', dbType: 'school' },
  { actor: 'COL', label: 'College', dbType: 'college' },
  { actor: 'UNI', label: 'University', dbType: 'university' },
  { actor: 'REC', label: 'Recruiter', dbType: 'company' },
]

function toLocalDateTimeInput(date) {
  const pad = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function calcDurationLabel(start, end) {
  const diffMs = new Date(end).getTime() - new Date(start).getTime()
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Invalid window'
  const mins = Math.round(diffMs / 60000)
  if (mins < 60) return `${mins} min`
  const hrs = Math.floor(mins / 60)
  const rem = mins % 60
  return rem > 0 ? `${hrs}h ${rem}m` : `${hrs}h`
}

export default function SpDashSessionsPage() {
  const [sessions, setSessions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [busySessionId, setBusySessionId] = useState(null)
  const [showCreate, setShowCreate] = useState(false)

  const [mode, setMode] = useState('webinar')
  const [title, setTitle] = useState('')
  const [scheduledStart, setScheduledStart] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 5 * 60000))
  )
  const [scheduledEnd, setScheduledEnd] = useState(() =>
    toLocalDateTimeInput(new Date(Date.now() + 65 * 60000))
  )
  const [allInstitutions, setAllInstitutions] = useState(false)
  const [organizations, setOrganizations] = useState([])
  const [pickerType, setPickerType] = useState('SCH')
  const [pickerOrgId, setPickerOrgId] = useState('')
  const [orgAcademic, setOrgAcademic] = useState(null)
  const [schoolClassId, setSchoolClassId] = useState('')
  const [collegeDeptId, setCollegeDeptId] = useState('')
  const [collegeProgId, setCollegeProgId] = useState('')
  const [collegeSectionId, setCollegeSectionId] = useState('')
  const [selectedAudiences, setSelectedAudiences] = useState([])
  const [creating, setCreating] = useState(false)
  const [attendanceModal, setAttendanceModal] = useState(null)
  const [roomModalUrl, setRoomModalUrl] = useState(null)
  const [roomUiOrigin, setRoomUiOrigin] = useState('')

  const loadSessions = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [data, orgData] = await Promise.all([
        callConnectApi('/sessions'),
        callConnectApi('/organizations').catch(() => ({ organizations: [] })),
      ])
      const visibleSessions = (data.sessions || []).filter(
        (s) =>
          s.connect_policy_versions?.mode !== 'classroom' ||
          s.sponsor_ref === '00000000-0000-0000-0000-000000000001'
      )
      setSessions(visibleSessions)
      setOrganizations(orgData.organizations || [])
    } catch (err) {
      setError(err.message || 'Failed to load sessions')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadSessions()
  }, [loadSessions])

  useEffect(() => {
    const onMsg = (event) => {
      if (!roomUiOrigin || event.origin !== roomUiOrigin) return
      if (event.data?.type === 'CONNECT_ROOM_CLOSED') {
        setRoomModalUrl(null)
        setRoomUiOrigin('')
        if (event.data?.ended) loadSessions()
      }
    }
    window.addEventListener('message', onMsg)
    return () => window.removeEventListener('message', onMsg)
  }, [loadSessions, roomUiOrigin])

  const filteredOrgs = organizations.filter((o) => {
    const typeInfo = AUDIENCE_TYPES.find((t) => t.actor === pickerType)
    return !typeInfo || o.organization_type === typeInfo.dbType
  })
  const activePickerOrgId = pickerOrgId || filteredOrgs[0]?.id || ''

  useEffect(() => {
    if (!showCreate || allInstitutions || !activePickerOrgId) {
      setOrgAcademic(null)
      return
    }
    let cancelled = false
    callConnectApi(`/academic-options?orgId=${encodeURIComponent(activePickerOrgId)}`)
      .then((res) => {
        if (!cancelled) setOrgAcademic(res)
      })
      .catch(() => {
        if (!cancelled) setOrgAcademic(null)
      })
    return () => {
      cancelled = true
    }
  }, [showCreate, allInstitutions, activePickerOrgId])

  const visiblePrograms = (orgAcademic?.programs || []).filter((p) => !collegeDeptId || p.department_id === collegeDeptId)
  const visibleSections = (orgAcademic?.programSections || []).filter(
    (s) => (!collegeDeptId || s.department_id === collegeDeptId) && (!collegeProgId || s.program_id === collegeProgId)
  )

  const handleAddAudience = () => {
    const orgIdToAdd = activePickerOrgId
    if (!orgIdToAdd) return
    const org = organizations.find((o) => o.id === orgIdToAdd)
    const typeLabel = AUDIENCE_TYPES.find((t) => t.actor === pickerType)?.label || pickerType

    let groupType = 'org'
    let groupKey = orgIdToAdd
    let detailLabel = 'Entire Institution'

    if (pickerType === 'SCH' && schoolClassId) {
      const sc = orgAcademic?.schoolClasses?.find((c) => c.id === schoolClassId)
      groupType = 'school_class'
      groupKey = schoolClassId
      detailLabel = sc ? `${sc.grade} ${sc.section} (${sc.name})` : 'Class'
    } else if (pickerType === 'COL' && collegeSectionId) {
      const sec = orgAcademic?.programSections?.find((s) => s.id === collegeSectionId)
      groupType = 'program_section'
      groupKey = collegeSectionId
      detailLabel = sec ? `Sem ${sec.semester} - ${sec.section}` : 'Section'
    } else if (pickerType === 'COL' && collegeProgId) {
      setError('Please select a section for the chosen program, or clear the program filter.')
      return
    } else if (pickerType === 'COL' && collegeDeptId) {
      const dept = orgAcademic?.departments?.find((d) => d.id === collegeDeptId)
      groupType = 'department'
      groupKey = collegeDeptId
      detailLabel = dept ? `Dept: ${dept.name}` : 'Department'
    }

    if (selectedAudiences.some((a) => a.targetOrgId === orgIdToAdd && a.groupKey === groupKey)) return
    setSelectedAudiences((prev) => [
      ...prev,
      {
        targetOrgId: orgIdToAdd,
        targetType: pickerType,
        groupType,
        groupKey,
        label: `${typeLabel}: ${org?.name || orgIdToAdd} • ${detailLabel}`,
      },
    ])
  }

  const handleCreate = async (e) => {
    e.preventDefault()
    if (!title.trim()) return
    if (!allInstitutions && selectedAudiences.length === 0) {
      setError('Add at least one target organization, or select "All Institutions (Platform-wide)".')
      return
    }
    const startMs = new Date(scheduledStart).getTime()
    const endMs = new Date(scheduledEnd).getTime()
    if (!Number.isFinite(startMs) || startMs < Date.now() - 60000) {
      setError('Start time cannot be in the past.')
      return
    }
    if (!Number.isFinite(endMs) || endMs <= startMs) {
      setError('End time must be after Start time.')
      return
    }
    setCreating(true)
    setError(null)
    try {
      await callConnectApi('/sessions', {
        method: 'POST',
        body: JSON.stringify({
          mode,
          title: title.trim(),
          scheduledStart: new Date(startMs).toISOString(),
          scheduledEnd: new Date(endMs).toISOString(),
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata',
          audiences: allInstitutions
            ? undefined
            : selectedAudiences.map((a) => ({
                targetOrgId: a.targetOrgId,
                targetType: a.targetType,
                groupType: a.groupType,
                groupKey: a.groupKey,
              })),
        }),
      })
      setTitle('')
      setAllInstitutions(false)
      setSelectedAudiences([])
      setShowCreate(false)
      await loadSessions()
    } catch (err) {
      setError(err.message || 'Failed to create session')
    } finally {
      setCreating(false)
    }
  }

  const handleStart = async (sessionId) => {
    if (busySessionId) return
    setBusySessionId(sessionId)
    setError(null)
    try {
      await callConnectApi(`/sessions/${sessionId}/start`, { method: 'POST' })
      await loadSessions()
    } catch (err) {
      setError(err.message || 'Failed to start session')
    } finally {
      setBusySessionId(null)
    }
  }

  const handleJoin = async (session) => {
    if (busySessionId) return
    setBusySessionId(session.id)
    setError(null)
    try {
      const joinData = await callConnectApi(`/sessions/${session.id}/join`, { method: 'POST' })
      const baseUrl = (joinData?.roomUiBaseUrl || process.env.NEXT_PUBLIC_SKILLPASSPORT_API_URL || '').replace(/\/+$/, '')
      if (!baseUrl) {
        throw new Error('Connect room URL is not configured.')
      }
      setRoomUiOrigin(new URL(baseUrl).origin)
      const encoded = btoa(unescape(encodeURIComponent(JSON.stringify({ title: session.title, joinData }))))
      setRoomModalUrl(`${baseUrl}/connect-room#data=${encoded}`)
    } catch (err) {
      setError(err.message || 'Failed to join session')
    } finally {
      setBusySessionId(null)
    }
  }

  const handleEnd = async (sessionId) => {
    if (busySessionId) return
    setBusySessionId(sessionId)
    setError(null)
    try {
      await callConnectApi(`/sessions/${sessionId}/end`, { method: 'POST' })
      await loadSessions()
    } catch (err) {
      setError(err.message || 'Failed to end session')
    } finally {
      setBusySessionId(null)
    }
  }

  const handleAttendance = async (session) => {
    try {
      const data = await callConnectApi(`/sessions/${session.id}/attendance`)
      setAttendanceModal({ title: session.title, rows: data.attendance || [] })
    } catch (err) {
      setError(err.message || 'Failed to load attendance')
    }
  }

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-white p-5 shadow-sm">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Online Sessions &amp; Webinars</h1>
          <p className="text-sm text-slate-500">
            SP2 Super Admin: Create webinars or classroom meets for Schools, Colleges, Universities, Recruiters, Educators, and Learners
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadSessions}
            className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={() => setShowCreate((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" /> Create Session
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {showCreate && (
        <form onSubmit={handleCreate} className="space-y-4 rounded-xl border bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">Create Webinar / Classroom Meet</h2>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Session Type</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm"
              >
                <option value="webinar">Webinar</option>
                <option value="classroom">Classroom Meet</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Multi-Institution Career Webinar"
                className="w-full rounded-lg border px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Start Time</label>
              <input
                type="datetime-local"
                required
                min={toLocalDateTimeInput(new Date())}
                value={scheduledStart}
                onChange={(e) => {
                  const val = e.target.value
                  if (!val) return
                  const nowMs = Date.now()
                  const chosenMs = new Date(val).getTime()
                  const clamped =
                    Number.isFinite(chosenMs) && chosenMs < nowMs
                      ? toLocalDateTimeInput(new Date(nowMs + 60000))
                      : val
                  setScheduledStart(clamped)
                  const sMs = new Date(clamped).getTime()
                  if (!scheduledEnd || new Date(scheduledEnd).getTime() <= sMs) {
                    setScheduledEnd(toLocalDateTimeInput(new Date(sMs + 60 * 60000)))
                  }
                }}
                className="w-full rounded-lg border px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">End Time</label>
              <input
                type="datetime-local"
                required
                min={scheduledStart || toLocalDateTimeInput(new Date())}
                value={scheduledEnd}
                onChange={(e) => {
                  const val = e.target.value
                  if (!val) return
                  const sMs = new Date(scheduledStart).getTime()
                  const eMs = new Date(val).getTime()
                  if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs <= sMs) {
                    setScheduledEnd(toLocalDateTimeInput(new Date(sMs + 15 * 60000)))
                    setError('End time must be after Start time — adjusted to +15 min.')
                    return
                  }
                  setError(null)
                  setScheduledEnd(val)
                }}
                className="w-full rounded-lg border px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Duration (Auto)</label>
              <input
                type="text"
                readOnly
                value={calcDurationLabel(scheduledStart, scheduledEnd)}
                className="w-full rounded-lg border bg-slate-50 px-3 py-2 text-sm text-slate-600"
              />
            </div>
            <div className="md:col-span-2">
              <div className="mb-2 flex items-center justify-between">
                <label className="block text-xs font-medium text-slate-700">
                  Target Institutions &amp; Academic Groups
                </label>
                <label className="flex items-center gap-1.5 text-xs font-medium text-blue-700">
                  <input
                    type="checkbox"
                    checked={allInstitutions}
                    onChange={(e) => setAllInstitutions(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  All Institutions (Platform-wide)
                </label>
              </div>
              {!allInstitutions && (
                <>
                  <div className="flex flex-wrap gap-2">
                    <select
                      value={pickerType}
                      onChange={(e) => {
                        setPickerType(e.target.value)
                        setPickerOrgId('')
                        setSchoolClassId('')
                        setCollegeDeptId('')
                        setCollegeProgId('')
                        setCollegeSectionId('')
                      }}
                      className="rounded-lg border px-3 py-2 text-sm"
                    >
                      {AUDIENCE_TYPES.map((t) => (
                        <option key={t.actor} value={t.actor}>{t.label}</option>
                      ))}
                    </select>
                    <select
                      value={activePickerOrgId}
                      onChange={(e) => {
                        setPickerOrgId(e.target.value)
                        setSchoolClassId('')
                        setCollegeDeptId('')
                        setCollegeProgId('')
                        setCollegeSectionId('')
                      }}
                      className="min-w-[180px] flex-1 rounded-lg border px-3 py-2 text-sm"
                    >
                      {filteredOrgs.length === 0 ? (
                        <option value="">No organizations found</option>
                      ) : (
                        filteredOrgs.map((o) => (
                          <option key={o.id} value={o.id}>{o.name}</option>
                        ))
                      )}
                    </select>

                    {pickerType === 'SCH' && (orgAcademic?.schoolClasses?.length || 0) > 0 && (
                      <select
                        value={schoolClassId}
                        onChange={(e) => setSchoolClassId(e.target.value)}
                        className="rounded-lg border px-3 py-2 text-sm"
                      >
                        <option value="">Entire School</option>
                        {orgAcademic.schoolClasses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.grade} {c.section} ({c.name})
                          </option>
                        ))}
                      </select>
                    )}

                    {pickerType === 'COL' && (orgAcademic?.departments?.length || 0) > 0 && (
                      <>
                        <select
                          value={collegeDeptId}
                          onChange={(e) => {
                            setCollegeDeptId(e.target.value)
                            setCollegeProgId('')
                            setCollegeSectionId('')
                          }}
                          className="rounded-lg border px-3 py-2 text-sm"
                        >
                          <option value="">All Departments</option>
                          {orgAcademic.departments.map((d) => (
                            <option key={d.id} value={d.id}>{d.name}</option>
                          ))}
                        </select>
                        <select
                          value={collegeProgId}
                          onChange={(e) => {
                            setCollegeProgId(e.target.value)
                            setCollegeSectionId('')
                          }}
                          className="rounded-lg border px-3 py-2 text-sm"
                        >
                          <option value="">All Programs</option>
                          {visiblePrograms.map((p) => (
                            <option key={p.id} value={p.id}>{p.name}</option>
                          ))}
                        </select>
                        <select
                          value={collegeSectionId}
                          onChange={(e) => setCollegeSectionId(e.target.value)}
                          className="rounded-lg border px-3 py-2 text-sm"
                        >
                          <option value="">All Sections</option>
                          {visibleSections.map((s) => (
                            <option key={s.id} value={s.id}>
                              Sem {s.semester} - {s.section}
                            </option>
                          ))}
                        </select>
                      </>
                    )}

                    <button
                      type="button"
                      onClick={handleAddAudience}
                      disabled={filteredOrgs.length === 0}
                      className="rounded-lg bg-slate-800 px-3 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
                    >
                      + Add
                    </button>
                  </div>
                  {selectedAudiences.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {selectedAudiences.map((a) => (
                        <span
                          key={`${a.targetOrgId}:${a.groupKey}`}
                          className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2.5 py-1 text-xs font-medium text-blue-700"
                        >
                          {a.label}
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedAudiences((prev) =>
                                prev.filter((x) => !(x.targetOrgId === a.targetOrgId && x.groupKey === a.groupKey))
                              )
                            }
                            className="ml-0.5 text-blue-500 hover:text-blue-800"
                          >
                            ✕
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg border px-4 py-2 text-xs font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {creating ? 'Creating...' : 'Create & Notify Users'}
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {loading ? (
          <div className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">
            Loading sessions...
          </div>
        ) : sessions.length === 0 ? (
          <div className="rounded-xl border bg-white p-8 text-center text-sm text-slate-500">
            No sessions scheduled yet. Click &ldquo;Create Session&rdquo; to schedule one.
          </div>
        ) : (
          sessions.map((s) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-white p-4 shadow-sm">
              <div className="flex items-start gap-3">
                <div className="rounded-lg bg-blue-50 p-2.5 text-blue-600">
                  <Video className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="font-semibold text-slate-900">{s.title}</h3>
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium uppercase text-slate-700">
                      {s.connect_policy_versions?.mode || 'webinar'}
                    </span>
                    <span className="rounded bg-blue-100 px-2 py-0.5 text-[11px] font-medium uppercase text-blue-700">
                      {s.state}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {new Date(s.scheduled_start).toLocaleString()} &ndash; {new Date(s.scheduled_end).toLocaleTimeString()}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {s.state === 'scheduled' && (
                  <button
                    type="button"
                    disabled={busySessionId === s.id}
                    onClick={() => handleStart(s.id)}
                    className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" /> Start Room
                  </button>
                )}
                {s.state === 'live' && (
                  <>
                    <button
                      type="button"
                      disabled={busySessionId === s.id}
                      onClick={() => handleJoin(s)}
                      className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      <Video className="h-3.5 w-3.5" /> Join Room
                    </button>
                    <button
                      type="button"
                      disabled={busySessionId === s.id}
                      onClick={() => handleEnd(s.id)}
                      className="rounded-lg bg-rose-600 px-3 py-2 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-50"
                    >
                      End Room
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => handleAttendance(s)}
                  className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Users className="h-3.5 w-3.5" /> Attendance
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {roomModalUrl && (
        <div className="fixed inset-0 z-[9999] bg-slate-950">
          <button
            type="button"
            onClick={() => setRoomModalUrl(null)}
            className="absolute right-4 top-3 z-10 rounded-lg border border-slate-700 bg-slate-900/90 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
          >
            Close
          </button>
          <iframe
            src={roomModalUrl}
            title="Live Connect Session"
            allow="camera; microphone; display-capture; autoplay; fullscreen"
            className="h-full w-full border-0"
          />
        </div>
      )}

      {attendanceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="font-semibold text-slate-900">Attendance &mdash; {attendanceModal.title}</h3>
              <button type="button" onClick={() => setAttendanceModal(null)} className="text-sm text-slate-500">
                Close
              </button>
            </div>
            <div className="max-h-80 space-y-2 overflow-y-auto">
              {attendanceModal.rows.length === 0 ? (
                <p className="text-sm text-slate-500">No attendance records yet.</p>
              ) : (
                attendanceModal.rows.map((row) => {
                  const summary = row.connect_attendance_summary
                  const totalSec = summary?.connected_seconds || 0
                  const mins = Math.floor(totalSec / 60)
                  const secs = totalSec % 60
                  return (
                    <div key={row.id} className="flex items-center justify-between rounded-lg border p-3 text-xs">
                      <div className="space-y-0.5">
                        <p className="font-medium text-slate-900">
                          {row.user_name || row.user_id} ({row.role})
                        </p>
                        <p className="text-slate-500">
                          Joined: {summary?.first_join ? new Date(summary.first_join).toLocaleTimeString() : '—'} &bull;{' '}
                          Left:{' '}
                          {summary?.last_leave
                            ? new Date(summary.last_leave).toLocaleTimeString()
                            : summary?.first_join
                              ? 'In session'
                              : '—'}
                        </p>
                      </div>
                      <span className="font-semibold text-slate-800">
                        {mins > 0 ? `${mins}m ${secs}s` : `${secs}s`}
                      </span>
                    </div>
                  )
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
