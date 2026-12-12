import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { EVERYONE, LEARNER_GROUPS } from '@/lib/certificates/course-certificate';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];

const CourseId = z.string().uuid();
// Only the rules being changed are sent. A null template removes the rule, so the default applies again.
const RulesUpdate = z.object({
    rules: z.array(z.object({
        group: z.enum([EVERYONE, ...LEARNER_GROUPS.map((group) => group.value)]),
        templateId: z.string().uuid().nullable(),
    }).strict())
        .min(1)
        .refine((rules) => new Set(rules.map((rule) => rule.group)).size === rules.length, 'Each learner type can be sent once'),
}).strict();

const fail = (status, error) => NextResponse.json({ error }, { status });
const serverError = (action, error) => {
    console.error(`[Course certificate] ${action} failed:`, error);
    return fail(500, 'Something went wrong. Please try again.');
};

const findCourse = (id) => supabaseAdmin.from('courses')
    .select('course_id, course_type').eq('course_id', id).is('deleted_at', null).maybeSingle();

const rulesByGroup = (rows) => Object.fromEntries(rows.map((row) => [row.learner_group ?? EVERYONE, row.template_id]));

/** GET /api/courses/[id]/certificate - the designs, this course's rules and the default rules. */
export async function GET(request, { params }) {
    try {
        const { error: authError } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const { id } = await params;
        if (!CourseId.safeParse(id).success) return fail(400, 'Invalid course');

        const [course, templates, rules] = await Promise.all([
            findCourse(id),
            // ponytail: sends every design's HTML for the preview. Load it per design if there are ever dozens.
            supabaseAdmin.from('certificate_templates')
                .select('id, name, version, status, html_template, labels, width, height')
                .neq('status', 'draft').order('name').order('version', { ascending: false }),
            supabaseAdmin.from('certificate_template_assignments')
                .select('course_id, learner_group, template_id').or(`course_id.is.null,course_id.eq.${id}`),
        ]);
        const error = course.error || templates.error || rules.error;
        if (error) return serverError('Load', error);
        if (!course.data) return fail(404, 'Course not found');

        return NextResponse.json({
            success: true,
            data: {
                courseType: course.data.course_type === 'webinar' ? 'webinar' : 'course',
                templates: templates.data,
                courseRules: rulesByGroup(rules.data.filter((rule) => rule.course_id !== null)),
                defaultRules: rulesByGroup(rules.data.filter((rule) => rule.course_id === null)),
            },
        });
    } catch (error) {
        return serverError('Load', error);
    }
}

/** PUT /api/courses/[id]/certificate - change which design this course uses. */
export async function PUT(request, { params }) {
    try {
        const { error: authError, user } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const { id } = await params;
        if (!CourseId.safeParse(id).success) return fail(400, 'Invalid course');
        const body = RulesUpdate.safeParse(await request.json().catch(() => null));
        if (!body.success) return fail(400, 'Invalid certificate selection');

        const toSave = body.data.rules.filter((rule) => rule.templateId);
        const toRemove = body.data.rules.filter((rule) => !rule.templateId).map((rule) => rule.group);
        const templateIds = [...new Set(toSave.map((rule) => rule.templateId))];

        const [course, published] = await Promise.all([
            findCourse(id),
            supabaseAdmin.from('certificate_templates').select('id').eq('status', 'published').in('id', templateIds),
        ]);
        if (course.error || published.error) return serverError('Save', course.error || published.error);
        if (!course.data) return fail(404, 'Course not found');
        if (published.data.length !== templateIds.length) {
            return fail(409, 'A selected certificate is no longer available. Please reopen this window and choose again.');
        }

        // Two writes, but both can be repeated safely: if the second fails, saving again finishes the job.
        if (toSave.length) {
            const { error } = await supabaseAdmin.from('certificate_template_assignments').upsert(
                toSave.map((rule) => ({
                    course_id: id,
                    learner_group: rule.group === EVERYONE ? null : rule.group,
                    template_id: rule.templateId,
                    updated_by: user.id,
                })),
                { onConflict: 'course_id,learner_group' },
            );
            if (error) return serverError('Save', error);
        }
        if (toRemove.length) {
            const groups = toRemove.filter((group) => group !== EVERYONE);
            const filters = [
                ...(toRemove.includes(EVERYONE) ? ['learner_group.is.null'] : []),
                ...(groups.length ? [`learner_group.in.(${groups.join(',')})`] : []),
            ];
            const { error } = await supabaseAdmin.from('certificate_template_assignments')
                .delete().eq('course_id', id).or(filters.join(','));
            if (error) return serverError('Save', error);
        }

        await logAudit(user.id, 'update_course_certificate', id, { rules: body.data.rules });
        return NextResponse.json({ success: true });
    } catch (error) {
        return serverError('Save', error);
    }
}
