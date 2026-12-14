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

/**
 * Gives every course in courseIds the changed rules. Returns an { status, error } the admin can act on, or null when saved.
 * Database failures are thrown. Every write can be repeated safely: if one part fails, saving again finishes the job.
 */
export async function saveCourseCertificates(courseIds, rules, userId) {
    const toSave = rules.filter((rule) => rule.templateId)
    const toRemove = rules.filter((rule) => !rule.templateId).map((rule) => rule.group)
    const templateIds = [...new Set(toSave.map((rule) => rule.templateId))]
    const parts = inParts(courseIds)

    // Check everything before the first write, so a bad request changes nothing.
    const [published, ...found] = await Promise.all([
        supabaseAdmin.from('certificate_templates').select('id').eq('status', 'published').in('id', templateIds),
        ...parts.map((part) => supabaseAdmin.from('courses').select('course_id').in('course_id', part).is('deleted_at', null)),
    ])
    for (const result of [published, ...found]) throwIf(result.error)
    if (found.reduce((count, result) => count + result.data.length, 0) !== courseIds.length) {
        return { status: 404, error: courseIds.length === 1 ? 'Course not found' : 'Some selected courses no longer exist. Please refresh and try again.' }
    }
    if (published.data.length !== templateIds.length) {
        return { status: 409, error: 'A selected certificate is no longer available. Please reopen this window and choose again.' }
    }

    const groups = toRemove.filter((group) => group !== EVERYONE)
    const removeFilter = [
        ...(toRemove.includes(EVERYONE) ? ['learner_group.is.null'] : []),
        ...(groups.length ? [`learner_group.in.(${groups.join(',')})`] : []),
    ].join(',')

    for (const part of parts) {
        if (toSave.length) {
            const { error } = await supabaseAdmin.from('certificate_template_assignments').upsert(
                part.flatMap((courseId) => toSave.map((rule) => ({
                    course_id: courseId,
                    learner_group: rule.group === EVERYONE ? null : rule.group,
                    template_id: rule.templateId,
                    updated_by: userId,
                }))),
                { onConflict: 'course_id,learner_group' },
            )
            throwIf(error)
        }
        if (removeFilter) {
            // Limited to these courses: without the course filter, the default rules would be removed too.
            const { error } = await supabaseAdmin.from('certificate_template_assignments')
                .delete().in('course_id', part).or(removeFilter)
            throwIf(error)
        }
    }
    return null
}
