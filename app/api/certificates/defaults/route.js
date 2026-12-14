import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { EVERYONE } from '@/lib/certificates/course-certificate';
import { CertificateRules, saveDefaultCertificates } from '@/lib/certificates/save-course-certificates';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];

const DefaultsUpdate = z.object({ rules: CertificateRules }).strict();

const fail = (status, error) => NextResponse.json({ error }, { status });
const serverError = (action, error) => {
    console.error(`[Default certificates] ${action} failed:`, error);
    return fail(500, 'Something went wrong. Please try again.');
};

/** GET /api/certificates/defaults - the designs and the default rule of each learner type. */
export async function GET(request) {
    try {
        const { error: authError } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const [templates, rules] = await Promise.all([
            // Retired designs are sent too, so a default that still uses one can be shown by name.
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

/** PUT /api/certificates/defaults - change the default design of one or more learner types. */
export async function PUT(request) {
    try {
        const { error: authError, user } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const body = DefaultsUpdate.safeParse(await request.json().catch(() => null));
        if (!body.success) return fail(400, 'Invalid certificate selection');

        const problem = await saveDefaultCertificates(body.data.rules, user.id);
        if (problem) return fail(problem.status, problem.error);

        await logAudit(user.id, 'update_default_certificates', 'all courses', { rules: body.data.rules });
        return NextResponse.json({ success: true });
    } catch (error) {
        return serverError('Save', error);
    }
}
