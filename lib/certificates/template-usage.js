import { supabaseAdmin } from '@/lib/supabase-admin'
import { EVERYONE } from './course-certificate'

// Rules of deleted courses are left out: no admin can open those courses to change them.
const rules = () => supabaseAdmin.from('certificate_template_assignments')

/** How many certificate settings use the design: the defaults plus the rules of courses that still exist. */
export async function countUsage(templateId) {
    const [defaults, courses] = await Promise.all([
        rules().select('id', { count: 'exact', head: true }).eq('template_id', templateId).is('course_id', null),
        rules().select('id, courses!inner(deleted_at)', { count: 'exact', head: true })
            .eq('template_id', templateId).is('courses.deleted_at', null),
    ])
    const error = defaults.error || courses.error
    if (error) throw error
    return (defaults.count ?? 0) + (courses.count ?? 0)
}

/**
 * Every certificate setting that uses the design, defaults first, then courses by name.
 * Each is { courseId, courseName, group }; courseId is null for a default.
 */
export async function listUsage(templateId) {
    // ponytail: reads up to 1000 settings (PostgREST max_rows), plenty to show the admin what to change first.
    const { data, error } = await rules()
        .select('course_id, learner_group, courses(title, deleted_at)')
        .eq('template_id', templateId)
    if (error) throw error
    return data
        .filter((rule) => rule.course_id === null || (rule.courses && !rule.courses.deleted_at))
        .map((rule) => ({ courseId: rule.course_id, courseName: rule.courses?.title ?? null, group: rule.learner_group ?? EVERYONE }))
        .sort((a, b) => (a.courseId === null ? -1 : b.courseId === null ? 1 : a.courseName.localeCompare(b.courseName)))
}
