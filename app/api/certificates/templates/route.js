import { logAudit } from '@/lib/services/auditService';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { getSharedAssetsBucket } from '@/lib/services/course-assets-r2';
import { imageFiles, linkedImageProblem, linkImages, MAX_TEMPLATE_LENGTH, templateProblems } from '@/lib/certificates/template-safety';
import { countUsage } from '@/lib/certificates/template-usage';
import { NextResponse } from 'next/server';
import { z } from 'zod';

const ADMIN_ROLES = ['super_admin', 'admin', 'rm_admin'];
const MAX_IMAGES = 20;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// The admin's own file names, as used in <img src="...">. No folders: the browser sends only the name.
const IMAGE_NAME = /^[\w-]+(\.[\w-]+)*\.(png|jpe?g|webp|svg)$/i;

const Design = z.object({
    name: z.string().trim().min(1).max(120),
    width: z.coerce.number().int().min(100).max(8000),
    height: z.coerce.number().int().min(100).max(8000),
    html: z.string().min(1).max(MAX_TEMPLATE_LENGTH),
}).strict();

const fail = (status, error, problems) => NextResponse.json({ error, ...(problems && { problems }) }, { status });
const serverError = (action, error) => {
    console.error(`[Certificate designs] ${action} failed:`, error);
    return fail(500, 'Something went wrong. Please try again.');
};

// The browser converts every image to WebP before upload. Check the bytes, never the file name.
const isWebp = (bytes) => bytes.length > 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';

// Unique and only [a-z0-9_], as the code CHECK on certificate_templates requires.
const codeFor = (name) => `${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'design'}_${crypto.randomUUID().slice(0, 8)}`;

/** GET /api/certificates/templates - every design that is not deleted, with how many certificate settings use it. */
export async function GET(request) {
    try {
        const { error: authError } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const templates = await supabaseAdmin.from('certificate_templates')
            .select('id, code, version, name, status, html_template, labels, width, height, created_at')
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
    try {
        const { error: authError, user } = await authenticateSSORequest(request, ADMIN_ROLES);
        if (authError) return authError;

        const form = await request.formData().catch(() => null);
        if (!form) return fail(400, 'Invalid design upload');
        const files = form.getAll('images');
        const design = Design.safeParse(Object.fromEntries([...form.entries()].filter(([key]) => key !== 'images')));
        if (!design.success) return fail(400, 'Please give the design a name, a size between 100 and 8000 pixels, and an HTML file.');
        if (files.length > MAX_IMAGES) return fail(400, `A design can have at most ${MAX_IMAGES} images.`);
        const linked = linkedImageProblem(design.data.html);
        if (linked) return fail(400, 'This design cannot be used yet.', [linked]);

        const images = new Map();
        for (const file of files) {
            if (typeof file === 'string' || !IMAGE_NAME.test(file.name) || images.has(file.name)) {
                return fail(400, 'Each image needs its own file name, ending in .png, .jpg, .webp or .svg.');
            }
            if (file.size > MAX_IMAGE_BYTES) return fail(400, `The image "${file.name}" is larger than 2 MB.`);
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (!isWebp(bytes)) return fail(400, `The image "${file.name}" could not be read. Please add it again.`);
            images.set(file.name, bytes);
        }

        // Only the images the design uses are saved, each under a new id.
        const used = imageFiles(design.data.html).filter((name) => images.has(name));
        const ids = new Map(used.map((name) => [name, crypto.randomUUID()]));
        const html = linkImages(design.data.html, ids);
        const problems = templateProblems(html);
        if (problems.length) return fail(400, 'This design cannot be used yet.', problems);

        bucket = await getSharedAssetsBucket();
        for (const [name, id] of ids) {
            const key = `certificate-designs/${id}.webp`;
            await bucket.put(key, images.get(name), { httpMetadata: { contentType: 'image/webp' } });
            saved.push(key);
        }

        const inserted = await supabaseAdmin.from('certificate_templates').insert({
            code: codeFor(design.data.name),
            version: 1,
            name: design.data.name,
            status: 'draft',
            html_template: html,
            labels: {},
            width: design.data.width,
            height: design.data.height,
        }).select('id').single();
        if (inserted.error) throw inserted.error;
        saved.length = 0; // the design now uses these images: keep them even if a later step fails

        await logAudit(user.id, 'upload_certificate_template', design.data.name, { templateId: inserted.data.id, images: ids.size });
        return NextResponse.json({ success: true, data: { id: inserted.data.id } }, { status: 201 });
    } catch (error) {
        // Nothing points at these images unless the design was saved, so remove them.
        await Promise.all(saved.map((key) => bucket.delete(key).catch(() => {})));
        return serverError('Upload', error);
    }
}
