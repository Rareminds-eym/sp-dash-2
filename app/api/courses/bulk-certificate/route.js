import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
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

/** GET /api/courses/bulk-certificate - the designs an admin can give to many courses. */
export async function GET(request) {
    try {
        const { error: authError } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const { data, error } = await supabaseAdmin.from('certificate_templates')
            .select('id, name, version, status, html_template, labels, width, height')
            .eq('status', 'published').order('name').order('version', { ascending: false });
        if (error) return serverError('Load', error);

        return NextResponse.json({ success: true, data: { templates: data } });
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
