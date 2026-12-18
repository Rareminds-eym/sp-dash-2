import { supabaseAdmin } from '@/lib/supabase-admin'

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
    // Deleted courses are left out by the database, as in countUsage, so they never fill the 1000 rows (PostgREST max_rows)
    // a read returns. While any setting still uses the design, this list is not empty.
    const [defaults, courses] = await Promise.all([
        rules().select('learner_group').eq('template_id', templateId).is('course_id', null),
        rules().select('course_id, learner_group, courses!inner(title, deleted_at)')
            .eq('template_id', templateId).is('courses.deleted_at', null),
    ])
    const error = defaults.error || courses.error
    if (error) throw error
    const byGroup = (a, b) => a.group.localeCompare(b.group)
    return [
        ...defaults.data.map((rule) => ({ courseId: null, courseName: null, group: rule.learner_group })).sort(byGroup),
        ...courses.data.map((rule) => ({ courseId: rule.course_id, courseName: rule.courses.title ?? '', group: rule.learner_group }))
            .sort((a, b) => a.courseName.localeCompare(b.courseName) || byGroup(a, b)),
    ]
}
