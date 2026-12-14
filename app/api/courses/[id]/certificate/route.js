import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { EVERYONE } from '@/lib/certificates/course-certificate';
import { CertificateRules, saveCourseCertificates } from '@/lib/certificates/save-course-certificates';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];

const CourseId = z.string().uuid();
const RulesUpdate = z.object({ rules: CertificateRules }).strict();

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

        const problem = await saveCourseCertificates([id], body.data.rules, user.id);
        if (problem) return fail(problem.status, problem.error);

        await logAudit(user.id, 'update_course_certificate', id, { rules: body.data.rules });
        return NextResponse.json({ success: true });
    } catch (error) {
        return serverError('Save', error);
    }
}
