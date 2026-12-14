import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { EVERYONE } from '@/lib/certificates/course-certificate';
import { CertificateRules, saveCourseCertificates } from '@/lib/certificates/save-course-certificates';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];

// The course list selects at most 1000 courses at once (its "Select All" limit).
const BulkUpdate = z.object({
    courseIds: z.array(z.string().uuid()).min(1).max(1000),
    rules: CertificateRules,
}).strict();

const fail = (status, error) => NextResponse.json({ error }, { status });
const serverError = (action, error) => {
    console.error(`[Bulk course certificate] ${action} failed:`, error);
    return fail(500, 'Something went wrong. Please try again.');
};

/** GET /api/courses/bulk-certificate - the designs an admin can give to many courses, and the default rules. */
export async function GET(request) {
    try {
        const { error: authError } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const [templates, rules] = await Promise.all([
            // Retired designs are sent too, so a default that still uses one can be previewed. Only published ones can be chosen.
            supabaseAdmin.from('certificate_templates')
                .select('id, name, version, status, html_template, labels, width, height')
                .neq('status', 'draft').order('name').order('version', { ascending: false }),
            supabaseAdmin.from('certificate_template_assignments')
                .select('learner_group, template_id').is('course_id', null),
        ]);
        const error = templates.error || rules.error;
        if (error) return serverError('Load', error);

        return NextResponse.json({
            success: true,
            data: {
                templates: templates.data,
                defaultRules: Object.fromEntries(rules.data.map((rule) => [rule.learner_group ?? EVERYONE, rule.template_id])),
            },
        });
    } catch (error) {
        return serverError('Load', error);
    }
}

/** PUT /api/courses/bulk-certificate - change which design the selected courses use. */
export async function PUT(request) {
    try {
        const { error: authError, user } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const body = BulkUpdate.safeParse(await request.json().catch(() => null));
        if (!body.success) return fail(400, 'Invalid certificate selection');
        const courseIds = [...new Set(body.data.courseIds)];

        const problem = await saveCourseCertificates(courseIds, body.data.rules, user.id);
        if (problem) return fail(problem.status, problem.error);

        await logAudit(user.id, 'bulk_update_course_certificate', `${courseIds.length} courses`, { courseIds, rules: body.data.rules });
        return NextResponse.json({ success: true });
    } catch (error) {
        return serverError('Save', error);
    }
}
