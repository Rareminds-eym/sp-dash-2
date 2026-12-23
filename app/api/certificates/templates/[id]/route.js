import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { getSharedAssetsBucket } from '@/lib/services/course-assets-r2';
import {
    designFields, designHtml, FORM_TOO_LARGE, formTooLarge, prepareDesign, readForm, removeDesignImages, saveDesignImages,
} from '@/lib/certificates/design-upload';
import { designImageIds, sizeProblem, templateProblems } from '@/lib/certificates/template-safety';
import { listUsage } from '@/lib/certificates/template-usage';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];

// One change per request: publish a draft, or rename.
const Change = z.union([
    z.object({ status: z.literal('published') }).strict(),
    z.object({ name: z.string().trim().min(1).max(120) }).strict(),
]);

// updatedAt: the design as the admin opened it. html is sent only to replace the design's HTML.
const Edit = z.object({ ...designFields, updatedAt: z.string().datetime({ offset: true }), html: designHtml.optional() }).strict();
const CHANGED = 'This design was just changed by someone else. Please refresh.';

const fail = (status, error, extra) => NextResponse.json({ error, ...extra }, { status });
const serverError = (action, error) => {
    console.error(`[Certificate designs] ${action} failed:`, error);
    return fail(500, 'Something went wrong. Please try again.');
};
const designs = () => supabaseAdmin.from('certificate_templates');

/** Checks the admin and the id. Returns { user, id } or { response } to send back. */
async function start(request, params) {
    const { error: authError, user } = await authenticateSSORequest(request, ADMIN_ROLES);
    if (authError) return { response: authError };
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return { response: fail(400, 'Invalid design') };
    return { user, id };
}

/** Loads a design that is not deleted. Returns { design } or { response }. */
async function find(id, columns) {
    const found = await designs().select(columns).eq('id', id).neq('status', 'retired').maybeSingle();
    if (found.error) return { response: serverError('Load', found.error) };
    if (!found.data) return { response: fail(404, 'Design not found') };
    return { design: found.data };
}

/** GET /api/certificates/templates/:id - the certificate settings (courses and defaults) that use the design. */
export async function GET(request, { params }) {
    try {
        const { response, id } = await start(request, params);
        if (response) return response;
        const found = await find(id, 'id');
        if (found.response) return found.response;
        return NextResponse.json({ success: true, data: { usage: await listUsage(id) } });
    } catch (error) {
        return serverError('Load', error);
    }
}

/** PATCH /api/certificates/templates/:id - publish a draft ({ status: 'published' }) or rename ({ name }). */
export async function PATCH(request, { params }) {
    try {
        const { response, user, id } = await start(request, params);
        if (response) return response;
        const body = Change.safeParse(await request.json().catch(() => null));
        if (!body.success) return fail(400, 'Invalid change');

        const found = await find(id, 'id, name, status, html_template, labels');
        if (found.response) return found.response;
        const { design } = found;

        if (body.data.name) {
            const renamed = await designs().update({ name: body.data.name }).eq('id', id).select('id');
            if (renamed.error) return serverError('Rename', renamed.error);
            if (!renamed.data.length) return fail(404, 'Design not found');
            await logAudit(user.id, 'rename_certificate_template', body.data.name, { templateId: id, from: design.name });
            return NextResponse.json({ success: true });
        }

        if (design.status !== 'draft') return fail(409, 'This design is already published.');
        if (templateProblems(design.html_template, design.labels).length) {
            return fail(409, 'This design breaks the certificate rules, so it cannot be published.');
        }
        // Only change it if nobody else changed it first.
        const updated = await designs().update({ status: 'published' }).eq('id', id).eq('status', 'draft').select('id');
        if (updated.error) return serverError('Publish', updated.error);
        if (!updated.data.length) return fail(409, CHANGED);
        await logAudit(user.id, 'publish_certificate_template', design.name, { templateId: id });
        return NextResponse.json({ success: true });
    } catch (error) {
        return serverError('Change', error);
    }
}

/**
 * PUT /api/certificates/templates/:id - edit a draft: name, size and, optionally, new HTML with its images.
 * Form fields: name, width, height, updatedAt, and optionally html with its "images" (as in POST).
 * The size must match the design's .background element. A failed edit leaves the saved design and its images as they were.
 */
export async function PUT(request, { params }) {
    const saved = [];
    let bucket;
    let sent = false; // the update was sent: a failure after this may still have saved the design
    try {
        const { response, user, id } = await start(request, params);
        if (response) return response;
        if (formTooLarge(request)) return fail(413, FORM_TOO_LARGE);
        const form = await request.formData().catch(() => null);
        if (!form) return fail(400, 'Invalid design');
        const { files, fields } = readForm(form);
        const edit = Edit.safeParse(fields);
        if (!edit.success) return fail(400, 'Please give the design a name and a size between 100 and 8000 pixels.');
        const { name, width, height, updatedAt, html } = edit.data;
        if (files.length && !html) return fail(400, 'Images can only be added with a new HTML file.');

        const found = await find(id, 'id, name, status, html_template, labels, width, height, updated_at');
        if (found.response) return found.response;
        const { design } = found;
        if (design.status !== 'draft') return fail(409, 'Published designs cannot be changed. Upload a new design instead.');
        if (Date.parse(design.updated_at) !== Date.parse(updatedAt)) return fail(409, CHANGED);

        const prepared = html ? await prepareDesign(html, files, design.labels) : null;
        if (prepared?.error) return fail(400, prepared.error);
        const problems = [...(prepared?.problems ?? []), sizeProblem(html ?? design.html_template, width, height)].filter(Boolean);
        if (problems.length) return fail(400, 'This design cannot be saved yet.', { problems });

        if (prepared) {
            bucket = await getSharedAssetsBucket();
            await saveDesignImages(bucket, prepared.images, saved);
        }
        // Only change it if it is still the draft the admin opened.
        sent = true;
        const updated = await designs().update({ name, width, height, ...(prepared && { html_template: prepared.html }) })
            .eq('id', id).eq('status', 'draft').eq('updated_at', updatedAt).select('id');
        if (updated.error) throw updated.error;
        if (!updated.data.length) {
            await removeDesignImages(bucket, saved);
            return fail(409, CHANGED);
        }
        saved.length = 0; // the design now uses the new images: keep them even if a later step fails
        if (prepared) await removeDesignImages(bucket, designImageIds(design.html_template));

        await logAudit(user.id, 'edit_certificate_template', name, {
            templateId: id,
            from: { name: design.name, width: design.width, height: design.height },
            to: { name, width, height },
            htmlReplaced: Boolean(prepared),
        });
        return NextResponse.json({ success: true });
    } catch (error) {
        // Nothing uses the new images if the update was never sent, or the database refused it (its errors have a code).
        // After a timeout or a lost connection the design may already use them, so they are kept: a leftover image does no harm.
        if (!sent || error?.code) await removeDesignImages(bucket, saved);
        return serverError('Edit', error);
    }
}

/**
 * DELETE /api/certificates/templates/:id - delete a design no course or default uses.
 * Learners never need it again for issued certificates (they open their saved image). If issued certificates
 * still point to it, the database keeps the row and it is hidden (retired) instead; the admin sees it deleted either way.
 */
export async function DELETE(request, { params }) {
    try {
        const { response, user, id } = await start(request, params);
        if (response) return response;
        const found = await find(id, 'id, name, html_template');
        if (found.response) return found.response;
        const { design } = found;

        const usage = await listUsage(id);
        if (usage.length) {
            return fail(409, 'This design is still used. Choose another design for these first, then delete it.', { usage });
        }

        const deleted = await designs().delete().eq('id', id);
        let hidden = false;
        if (deleted.error?.code === '23503') {
            // Still referenced: by issued certificates, or by rules of deleted courses. Keep the row, hide it.
            // ponytail: a rule added between the usage check and here keeps pointing at the hidden design; that course
            // then shows it as "(retired)" and the admin picks again. A database trigger would close the gap.
            const retired = await designs().update({ status: 'retired' }).eq('id', id);
            if (retired.error) return serverError('Delete', retired.error);
            hidden = true;
        } else if (deleted.error) {
            return serverError('Delete', deleted.error);
        } else {
            // Each uploaded image belongs to this design only, so it can go too. A leftover image does no harm.
            const bucket = await getSharedAssetsBucket().catch(() => null);
            await Promise.all(designImageIds(design.html_template)
                .map((imageId) => bucket?.delete(`certificate-designs/${imageId}.webp`).catch(() => {})));
        }

        await logAudit(user.id, 'delete_certificate_template', design.name, { templateId: id, hidden });
        return NextResponse.json({ success: true });
    } catch (error) {
        return serverError('Delete', error);
    }
}
