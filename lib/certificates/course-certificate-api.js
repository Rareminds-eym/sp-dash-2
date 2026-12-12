/** Calls the certificate API of one course. Every failure becomes an error with a message fit to show. */
async function request(courseId, options, failureMessage) {
    const response = await fetch(`/api/courses/${courseId}/certificate`, options).catch(() => null)
    const body = await response?.json().catch(() => null)
    if (!response?.ok || !body) throw new Error(body?.error || failureMessage)
    return body.data
}

export const loadCourseCertificate = (courseId, signal) => (
    request(courseId, { signal }, 'Could not load certificates. Please try again.')
)

export const saveCourseCertificate = (courseId, rules) => request(courseId, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ rules }),
}, 'Could not save the certificate. Please try again.')
