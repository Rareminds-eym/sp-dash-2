import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { templateProblems } from '@/lib/certificates/template-safety';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];

const StatusChange = z.object({ status: z.enum(['published', 'retired']) }).strict();
// The status a design must have before each change.
const FROM = { published: ['draft', 'retired'], retired: ['published'] };

const fail = (status, error) => NextResponse.json({ error }, { status });
const serverError = (error) => {
    console.error('[Certificate designs] Status change failed:', error);
    return fail(500, 'Something went wrong. Please try again.');
};

/** PATCH /api/certificates/templates/:id - publish a design, or retire one that no certificate rule uses. */
export async function PATCH(request, { params }) {
    try {
        const { error: authError, user } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const { id } = await params;
        const body = StatusChange.safeParse(await request.json().catch(() => null));
        if (!z.string().uuid().safeParse(id).success || !body.success) return fail(400, 'Invalid status change');
        const { status } = body.data;

        const found = await supabaseAdmin.from('certificate_templates')
            .select('id, name, status, html_template, labels').eq('id', id).maybeSingle();
        if (found.error) return serverError(found.error);
        if (!found.data) return fail(404, 'Design not found');
        if (!FROM[status].includes(found.data.status)) return fail(409, `This design is ${found.data.status}, so it cannot be ${status}.`);

        if (status === 'published' && templateProblems(found.data.html_template, found.data.labels).length) {
            return fail(409, 'This design breaks the certificate rules, so it cannot be published.');
        }
        if (status === 'retired') {
            // A retired design is never given out, so learners on these rules would get no certificate.
            // ponytail: a rule added between this check and the update still points at the retired design; that
            // course shows "(retired)" and the admin picks again. A database trigger would close the gap.
            const usage = await supabaseAdmin.from('certificate_template_assignments')
                .select('id', { count: 'exact', head: true }).eq('template_id', id);
            if (usage.error) return serverError(usage.error);
            if (usage.count) {
                return fail(409, `This design is used by ${usage.count} certificate setting(s). Choose another design for those courses or defaults first.`);
            }
        }

        // Only change it if nobody else changed it first.
        const updated = await supabaseAdmin.from('certificate_templates')
            .update({ status }).eq('id', id).eq('status', found.data.status).select('id');
        if (updated.error?.code === '23505') return fail(409, 'Another version of this design is already published.');
        if (updated.error) return serverError(updated.error);
        if (!updated.data.length) return fail(409, 'This design was just changed by someone else. Please refresh.');

        await logAudit(user.id, 'update_certificate_template_status', found.data.name, { templateId: id, status });
        return NextResponse.json({ success: true });
    } catch (error) {
        return serverError(error);
    }
}
