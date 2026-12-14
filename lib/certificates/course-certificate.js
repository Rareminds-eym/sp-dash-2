// Same groups as the learner_group CHECK on certificate_template_assignments in the SkillPassport database:
// the three learner types SkillPassport offers. Event learners (such as 100k) have one of these types too.
export const LEARNER_GROUPS = [
    { value: 'school_learner', label: 'School learner' },
    { value: 'college_learner', label: 'College learner' },
    { value: 'teacher', label: 'Teacher' },
]

// Rules are keyed by learner group; this key is the rule for every learner (learner_group is NULL in the database).
export const EVERYONE = 'everyone'

/**
 * What a group gets when the course has no design of its own for that group.
 * Same order as SkillPassport: the course's "everyone" rule, then the group's default, then the default for everyone.
 */
export function fallbackFor(group, courseRules, defaultRules) {
    if (group === EVERYONE) return { templateId: defaultRules[EVERYONE] ?? null, source: 'default' }
    if (courseRules[EVERYONE]) return { templateId: courseRules[EVERYONE], source: 'course' }
    return { templateId: defaultRules[group] ?? defaultRules[EVERYONE] ?? null, source: 'default' }
}

// The design images are public files on the live SkillPassport site (allowed by img-src in next.config.js).
const ASSET_ORIGIN = 'https://skillpassport.rareminds.in'

// Uploaded design images live in R2. SkillPassport and this dashboard both serve them at this path from the same bucket,
// so the preview loads them from this dashboard: that works in every environment and is allowed by img-src 'self'.
export const DESIGN_IMAGE_PATH = '/api/storage/certificate-design-image'

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char])

/** The design filled with sample learner details. Show it only inside a sandboxed iframe. */
export function previewHtml(template, course) {
    const values = new Map(Object.entries({
        ...template.labels?.[course.type],
        base_url: ASSET_ORIGIN,
        learner_name: 'Sample Learner',
        learner_name_upper: 'SAMPLE LEARNER',
        learner_id: 'SP-0000',
        course_name: course.name,
        completion_date: 'January 1, 2027',
        issue_date: 'January 1, 2027',
        credential_id: 'SAMPLE-0000',
        college_name: 'Sample College',
    }))
    // A placeholder we have no value for stays visible, so the admin can spot it.
    const html = template.html_template.replaceAll(`{{base_url}}${DESIGN_IMAGE_PATH}`, DESIGN_IMAGE_PATH)
    return html.replace(/\{\{([^{}]*)\}\}/g, (match, name) => (
        values.has(name) ? escapeHtml(values.get(name)) : match
    ))
}
