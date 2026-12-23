import { z } from 'zod';
import { imageFiles, linkedImageProblem, linkImages, MAX_TEMPLATE_LENGTH, templateProblems } from './template-safety';

// Server only: the steps that uploading a design and editing a draft share.

const MAX_IMAGES = 20;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
// The largest form a valid design needs: every image at its limit, plus the HTML and the other fields.
const MAX_FORM_BYTES = MAX_IMAGES * MAX_IMAGE_BYTES + 1024 * 1024;
// The admin's own file names, as used in <img src="...">. No folders: the browser sends only the name.
const IMAGE_NAME = /^[\w-]+(\.[\w-]+)*\.(png|jpe?g|webp|svg)$/i;

export const designFields = {
    name: z.string().trim().min(1).max(120),
    width: z.coerce.number().int().min(100).max(8000),
    height: z.coerce.number().int().min(100).max(8000),
};
export const designHtml = z.string().min(1).max(MAX_TEMPLATE_LENGTH);

/** True when the request says it is larger than any valid design, so it can be refused before it is read into memory. */
export const formTooLarge = (request) => Number(request.headers.get('content-length')) > MAX_FORM_BYTES;
export const FORM_TOO_LARGE = `This upload is too large. A design can have at most ${MAX_IMAGES} images of 2 MB each.`;

/** Splits an upload form into its image files and its other fields. */
export const readForm = (form) => ({
    files: form.getAll('images'),
    fields: Object.fromEntries([...form.entries()].filter(([key]) => key !== 'images')),
});

// The browser converts every image to WebP before upload. Check the bytes, never the file name.
const isWebp = (bytes) => bytes.length > 12
    && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.subarray(8, 12)) === 'WEBP';

/**
 * Checks the HTML and its images and links them, without storing anything.
 * Returns { html, images: Map(new image id -> bytes) }, or { error } for a bad image, or { problems } for a design
 * that breaks the certificate rules.
 */
export async function prepareDesign(rawHtml, files, labels) {
    if (files.length > MAX_IMAGES) return { error: `A design can have at most ${MAX_IMAGES} images.` };
    const linked = linkedImageProblem(rawHtml);
    if (linked) return { problems: [linked] };

    const uploaded = new Map();
    for (const file of files) {
        if (typeof file === 'string' || !IMAGE_NAME.test(file.name) || uploaded.has(file.name)) {
            return { error: 'Each image needs its own file name, ending in .png, .jpg, .webp or .svg.' };
        }
        if (file.size > MAX_IMAGE_BYTES) return { error: `The image "${file.name}" is larger than 2 MB.` };
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!isWebp(bytes)) return { error: `The image "${file.name}" could not be read. Please add it again.` };
        uploaded.set(file.name, bytes);
    }

    // Only the images the design uses are saved, each under a new id.
    const used = imageFiles(rawHtml).filter((name) => uploaded.has(name));
    const ids = new Map(used.map((name) => [name, crypto.randomUUID()]));
    const html = linkImages(rawHtml, ids);
    const problems = templateProblems(html, labels);
    if (problems.length) return { problems };
    return { html, images: new Map([...ids].map(([name, id]) => [id, uploaded.get(name)])) };
}

const imageKey = (id) => `certificate-designs/${id}.webp`;

/** Stores the images. Each stored id is added to savedIds at once, so a caller can undo a save that fails half way. */
export async function saveDesignImages(bucket, images, savedIds) {
    for (const [id, bytes] of images) {
        await bucket.put(imageKey(id), bytes, { httpMetadata: { contentType: 'image/webp' } });
        savedIds.push(id);
    }
}

/** Best effort: a leftover image is not used by any design, so it does no harm. */
export const removeDesignImages = (bucket, ids) => (
    Promise.all(ids.map((id) => bucket?.delete(imageKey(id)).catch(() => {})))
);
