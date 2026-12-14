import { supabaseAdmin } from '@/lib/supabase-admin'
import { z } from 'zod'
import { EVERYONE, LEARNER_GROUPS } from './course-certificate'

// Only the rules being changed are sent. A null template removes the rule, so the default applies again.
export const CertificateRules = z.array(z.object({
    group: z.enum([EVERYONE, ...LEARNER_GROUPS.map((group) => group.value)]),
    templateId: z.string().uuid().nullable(),
}).strict())
    .min(1)
    .refine((rules) => new Set(rules.map((rule) => rule.group)).size === rules.length, 'Each learner type can be sent once')

// ponytail: course ids travel in the request URL of a filter, so long lists go in parts of this size to stay under URL limits.
const PART_SIZE = 200
const inParts = (ids) => Array.from({ length: Math.ceil(ids.length / PART_SIZE) }, (_, index) => ids.slice(index * PART_SIZE, (index + 1) * PART_SIZE))

const throwIf = (error) => { if (error) throw error }
const assignments = () => supabaseAdmin.from('certificate_template_assignments')
const UNAVAILABLE = { status: 409, error: 'A selected certificate is no longer available. Please reopen this window and choose again.' }

/** Splits the changed rules into the rows to save and the filter that removes the rest. */
function plan(rules) {
    const toSave = rules.filter((rule) => rule.templateId)
    const toRemove = rules.filter((rule) => !rule.templateId).map((rule) => rule.group)
    const groups = toRemove.filter((group) => group !== EVERYONE)
    return {
        toSave,
        templateIds: [...new Set(toSave.map((rule) => rule.templateId))],
        removeFilter: [
            ...(toRemove.includes(EVERYONE) ? ['learner_group.is.null'] : []),
            ...(groups.length ? [`learner_group.in.(${groups.join(',')})`] : []),
        ].join(','),
    }
}

const publishedTemplates = (templateIds) => (
    supabaseAdmin.from('certificate_templates').select('id').eq('status', 'published').in('id', templateIds)
)

/** Saves rule rows for one course, or for every course when courseId is null (the defaults). */
async function upsert(courseIds, toSave, userId) {
    const { error } = await assignments().upsert(
        courseIds.flatMap((courseId) => toSave.map((rule) => ({
            course_id: courseId,
            learner_group: rule.group === EVERYONE ? null : rule.group,
            template_id: rule.templateId,
            updated_by: userId,
        }))),
        { onConflict: 'course_id,learner_group' },
    )
    throwIf(error)
}

/**
 * Gives every course in courseIds the changed rules. Returns an { status, error } the admin can act on, or null when saved.
 * Database failures are thrown. Every write can be repeated safely: if one part fails, saving again finishes the job.
 */
export async function saveCourseCertificates(courseIds, rules, userId) {
    const { toSave, templateIds, removeFilter } = plan(rules)
    const parts = inParts(courseIds)

    // Check everything before the first write, so a bad request changes nothing.
    const [published, ...found] = await Promise.all([
        publishedTemplates(templateIds),
        ...parts.map((part) => supabaseAdmin.from('courses').select('course_id').in('course_id', part).is('deleted_at', null)),
    ])
    for (const result of [published, ...found]) throwIf(result.error)
    if (found.reduce((count, result) => count + result.data.length, 0) !== courseIds.length) {
        return { status: 404, error: courseIds.length === 1 ? 'Course not found' : 'Some selected courses no longer exist. Please refresh and try again.' }
    }
    if (published.data.length !== templateIds.length) return UNAVAILABLE

    for (const part of parts) {
        if (toSave.length) await upsert(part, toSave, userId)
        if (removeFilter) {
            // Limited to these courses: without the course filter, the default rules would be removed too.
            const { error } = await assignments().delete().in('course_id', part).or(removeFilter)
            throwIf(error)
        }
    }
    return null
}

/** Changes the default rules, used by every course without a rule of its own. Same results as saveCourseCertificates. */
export async function saveDefaultCertificates(rules, userId) {
    // Defaults are chosen per learner type. A learner type without a default gets no certificate from courses
    // that have no certificate of their own.
    if (rules.some((rule) => rule.group === EVERYONE)) {
        return { status: 400, error: 'Default certificates are set for each learner type.' }
    }
    const { toSave, templateIds, removeFilter } = plan(rules)

    const published = await publishedTemplates(templateIds)
    throwIf(published.error)
    if (published.data.length !== templateIds.length) return UNAVAILABLE

    if (toSave.length) await upsert([null], toSave, userId)
    if (removeFilter) {
        // Limited to the defaults: without the course filter, every course's own rules would be removed too.
        const { error } = await assignments().delete().is('course_id', null).or(removeFilter)
        throwIf(error)
    }
    return null
}
