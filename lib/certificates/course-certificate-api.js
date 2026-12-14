/** Calls a certificate API. Every failure becomes an error with a message fit to show. */
async function request(url, options, failureMessage) {
    const response = await fetch(url, options).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (!response?.ok || !body) throw new Error(body?.error || failureMessage)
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
