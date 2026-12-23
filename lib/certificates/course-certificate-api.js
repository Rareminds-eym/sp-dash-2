/** Calls a certificate API. Every failure becomes an error with a message fit to show. */
async function request(url, options, failureMessage) {
    const response = await fetch(url, options).catch(() => null)
    const body = await response?.json().catch(() => null)
    // problems: what is wrong with an uploaded design, one sentence each. usage: where a design is still used.
    if (!response?.ok || !body) {
        throw Object.assign(new Error(body?.error || failureMessage), {
            status: response?.status, problems: body?.problems ?? [], usage: body?.usage ?? null,
        })
    }
    return body.data
}

const LOAD_FAILED = 'Could not load certificates. Please try again.'
const put = (body) => ({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

export const loadCourseCertificate = (courseId, signal) => request(`/api/courses/${courseId}/certificate`, { signal }, LOAD_FAILED)

export const saveCourseCertificate = (courseId, rules) => (
    request(`/api/courses/${courseId}/certificate`, put({ rules }), 'Could not save the certificate. Please try again.')
)

export const loadCertificateDesigns = (signal) => request('/api/courses/bulk-certificate', { signal }, LOAD_FAILED)

export const saveBulkCertificates = (courseIds, rules) => (
    request('/api/courses/bulk-certificate', put({ courseIds, rules }), 'Could not save the certificates. Please try again.')
)

export const loadDefaultCertificates = (signal) => request('/api/certificates/defaults', { signal }, LOAD_FAILED)

export const saveDefaultCertificates = (rules) => (
    request('/api/certificates/defaults', put({ rules }), 'Could not save the default certificates. Please try again.')
)

export const loadCertificateTemplates = (signal) => request('/api/certificates/templates', { signal }, 'Could not load the certificate designs. Please try again.')

/** form: FormData with name, width, height, html and the WebP "images" the design uses. */
export const uploadCertificateTemplate = (form) => (
    request('/api/certificates/templates', { method: 'POST', body: form }, 'Could not upload the design. Please try again.')
)

/** Drafts only. form: FormData with name, width, height, updatedAt and, to replace the design, html and its "images". */
export const editCertificateTemplate = (id, form) => (
    request(`/api/certificates/templates/${id}`, { method: 'PUT', body: form }, 'Could not save the design. Please try again.')
)

const patch = (id, change) => (
    request(`/api/certificates/templates/${id}`, { ...put(change), method: 'PATCH' }, 'Could not change the design. Please try again.')
)

export const publishCertificateTemplate = (id) => patch(id, { status: 'published' })

export const renameCertificateTemplate = (id, name) => patch(id, { name })

/** The courses and defaults that use a design: [{ courseId, courseName, group }]. */
export const loadCertificateTemplateUsage = (id, signal) => (
    request(`/api/certificates/templates/${id}`, { signal }, 'Could not load where this design is used. Please try again.')
)

/** Fails with error.usage when courses or defaults still use the design. */
export const deleteCertificateTemplate = (id) => (
    request(`/api/certificates/templates/${id}`, { method: 'DELETE' }, 'Could not delete the design. Please try again.')
)
