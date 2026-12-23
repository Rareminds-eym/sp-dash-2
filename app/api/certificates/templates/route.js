import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { getSharedAssetsBucket } from '@/lib/services/course-assets-r2';
import {
    designFields, designHtml, FORM_TOO_LARGE, formTooLarge, prepareDesign, readForm, removeDesignImages, saveDesignImages,
} from '@/lib/certificates/design-upload';
import { countUsage } from '@/lib/certificates/template-usage';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];
const Design = z.object({ ...designFields, html: designHtml }).strict();

const fail = (status, error, problems) => NextResponse.json({ error, ...(problems && { problems }) }, { status });
const serverError = (action, error) => {
    console.error(`[Certificate designs] ${action} failed:`, error);
    return fail(500, 'Something went wrong. Please try again.');
};

// Unique and only [a-z0-9_], as the code CHECK on certificate_templates requires.
const codeFor = (name) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'design'}_${crypto.randomUUID().slice(0, 8)}`;

/** GET /api/certificates/templates - every design that is not deleted, with how many certificate settings use it. */
export async function GET(request) {
    try {
        const { error: authError } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const templates = await supabaseAdmin.from('certificate_templates')
            .select('id, code, version, name, status, html_template, labels, width, height, created_at, updated_at')
            // Retired = deleted here, but kept because issued certificates point to it.
            .neq('status', 'retired')
            .order('created_at', { ascending: false });
        if (templates.error) return serverError('Load', templates.error);

        // ponytail: two counts per design. Fine for tens of designs; use a grouped view if there are ever hundreds.
        const usedBy = await Promise.all(templates.data.map((template) => countUsage(template.id)));
        return NextResponse.json({
            success: true,
            data: { templates: templates.data.map((template, index) => ({ ...template, usedBy: usedBy[index] })) },
        });
    } catch (error) {
        return serverError('Load', error);
    }
}

/**
 * POST /api/certificates/templates - upload a design as a draft.
 * Form fields: name, width, height, html, and one "images" file per image the HTML uses (WebP, named as in the HTML).
 */
export async function POST(request) {
    const saved = [];
    let bucket;
    let sent = false; // the insert was sent: a failure after this may still have saved the design
    try {
        const { error: authError, user } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;
        if (formTooLarge(request)) return fail(413, FORM_TOO_LARGE);

        const form = await request.formData().catch(() => null);
        if (!form) return fail(400, 'Invalid design upload');
        const { files, fields } = readForm(form);
        const design = Design.safeParse(fields);
        if (!design.success) return fail(400, 'Please give the design a name, a size between 100 and 8000 pixels, and an HTML file.');
        const prepared = await prepareDesign(design.data.html, files);
        if (prepared.error) return fail(400, prepared.error);
        if (prepared.problems) return fail(400, 'This design cannot be used yet.', prepared.problems);

        bucket = await getSharedAssetsBucket();
        await saveDesignImages(bucket, prepared.images, saved);

        sent = true;
        const inserted = await supabaseAdmin.from('certificate_templates').insert({
            code: codeFor(design.data.name),
            version: 1,
            name: design.data.name,
            status: 'draft',
            html_template: prepared.html,
            labels: {},
            width: design.data.width,
            height: design.data.height,
        }).select('id').single();
        if (inserted.error) throw inserted.error;
        saved.length = 0; // the design now uses these images: keep them even if a later step fails

        await logAudit(user.id, 'upload_certificate_template', design.data.name, { templateId: inserted.data.id, images: prepared.images.size });
        return NextResponse.json({ success: true, data: { id: inserted.data.id } }, { status: 201 });
    } catch (error) {
        // Nothing points at these images unless the design was saved: certain when the insert was never sent, or the
        // database refused it (its errors have a code). After a timeout or a lost connection they are kept.
        if (!sent || error?.code) await removeDesignImages(bucket, saved);
        return serverError('Upload', error);
    }
}
