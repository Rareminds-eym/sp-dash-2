import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ from: vi.fn(), audit: vi.fn(), auth: vi.fn(), put: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: f.from } }));
vi.mock('@/lib/middleware/sso-auth', () => ({ authenticateSSORequest: f.auth }));
vi.mock('@/lib/services/auditService', () => ({ logAudit: f.audit }));
vi.mock('@/lib/services/course-assets-r2', () => ({ getSharedAssetsBucket: async () => ({ put: f.put, delete: f.remove }) }));
import { GET, POST } from '@/app/api/certificates/templates/route';
import { DELETE, GET as GET_ONE, PATCH, PUT } from '@/app/api/certificates/templates/[id]/route';

const DESIGN = 'b0000000-0000-4000-8000-000000000001';
const ADMIN = 'c0000000-0000-4000-8000-000000000001';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GOOD_HTML = '<div class="background"><img src="logo.png"><p>{{learner_name}}</p></div>';

type Result = { data?: unknown; error: unknown; count?: number };
let results: Record<string, Result | Result[]>;
let calls: Array<{ table: string; method: string; args: any[] }>;
const called = (table: string, method: string) => calls.filter((call) => call.table === table && call.method === method);

beforeEach(() => {
    vi.clearAllMocks();
    calls = [];
    results = {
        certificate_templates: { data: { id: DESIGN }, error: null },
        certificate_template_assignments: { count: 0, error: null },
    };
    f.auth.mockResolvedValue({ user: { id: ADMIN }, error: null });
    f.put.mockResolvedValue({});
    f.remove.mockResolvedValue(undefined);
    // Every query method returns the query itself; awaiting it gives that table's next result.
    f.from.mockImplementation((table: string) => {
        const query: any = new Proxy({}, {
            get: (_target, method: string) => method === 'then'
                ? (resolve: (value: Result) => void) => {
                    const result = results[table];
                    resolve(Array.isArray(result) ? result.shift()! : result);
                }
                : (...args: any[]) => { calls.push({ table, method, args }); return query; },
        });
        return query;
    });
});

const webp = (name: string) => new File([new Uint8Array([...'RIFF'].map((c) => c.charCodeAt(0)).concat([0, 0, 0, 0], [...'WEBPVP8 '].map((c) => c.charCodeAt(0))))], name, { type: 'image/webp' });
const upload = (fields: Record<string, string>, images: File[] = [], headers: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ name: 'Gold Seal', width: '1123', height: '794', html: GOOD_HTML, ...fields })) form.append(key, value);
    for (const image of images) form.append('images', image);
    return POST(new Request('http://localhost/api', { method: 'POST', body: form, headers }));
};
// Larger than 20 images of 2 MB plus the HTML: the form is refused before it is read.
const TOO_LARGE = { 'content-length': String(42 * 1024 * 1024) };

describe('certificate designs list', () => {
    it('returns when each design last changed, and hides database details when loading fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = { data: null, error: { message: 'secret detail' } };
        const response = await GET(new Request('http://localhost/api'));
        expect(called('certificate_templates', 'select')[0].args[0]).toContain('updated_at');
        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({ error: 'Something went wrong. Please try again.' });
    });

    it('returns every design that is not deleted, with how many settings of existing courses and defaults use it', async () => {
        results.certificate_templates = { data: [{ id: DESIGN, name: 'Gold' }, { id: 'other', name: 'Blue' }], error: null };
        // Per design: the defaults count, then the count of rules whose course is not deleted.
        results.certificate_template_assignments = [{ count: 1, error: null }, { count: 2, error: null }, { count: 0, error: null }, { count: 0, error: null }];
        const response = await GET(new Request('http://localhost/api'));
        expect((await response.json()).data.templates).toEqual([
            { id: DESIGN, name: 'Gold', usedBy: 3 }, { id: 'other', name: 'Blue', usedBy: 0 },
        ]);
        expect(called('certificate_templates', 'neq')[0].args).toEqual(['status', 'retired']);
        expect(called('certificate_template_assignments', 'is')).toContainEqual(expect.objectContaining({ args: ['courses.deleted_at', null] }));
    });
});

describe('certificate design upload', () => {
    it('saves the used WebP images to R2, links them in the HTML and saves a draft', async () => {
        const response = await upload({}, [webp('logo.png'), webp('unused.png')]);
        expect(response.status).toBe(201);

        expect(f.put).toHaveBeenCalledTimes(1); // the unused image is not stored
        const [key, , options] = f.put.mock.calls[0];
        const id = key.match(/^certificate-designs\/(.+)\.webp$/)[1];
        expect(id).toMatch(UUID);
        expect(options).toEqual({ httpMetadata: { contentType: 'image/webp' } });

        const [row] = called('certificate_templates', 'insert')[0].args;
        expect(row).toEqual({
            code: expect.stringMatching(/^gold_seal_[0-9a-f]{8}$/), version: 1, name: 'Gold Seal', status: 'draft',
            html_template: `<div class="background"><img src="{{base_url}}/api/storage/certificate-design-image?id=${id}"><p>{{learner_name}}</p></div>`,
            labels: {}, width: 1123, height: 794,
        });
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'upload_certificate_template', 'Gold Seal', { templateId: DESIGN, images: 1 });
    });

    it('explains every problem and stores nothing when the design breaks the rules', async () => {
        const response = await upload({ html: '<div class="background"><script>x</script><img src="logo.png"></div>' });
        expect(response.status).toBe(400);
        expect((await response.json()).problems).toEqual([
            'The <script> tag is not allowed.',
            'The image "logo.png" was not uploaded. Add a file with this name.',
        ]);
        expect(f.put).not.toHaveBeenCalled();
        expect(f.from).not.toHaveBeenCalled();
    });

    it.each([
        ['a file that is not really WebP', {}, [new File(['<svg onload=x>'], 'logo.png', { type: 'image/webp' })]],
        ['an image name with a folder', {}, [new File([''], '../logo.png')]],
        ['the same image twice', {}, [webp('logo.png'), webp('logo.png')]],
        ['no name', { name: ' ' }, [webp('logo.png')]],
        ['a size out of range', { width: '50' }, [webp('logo.png')]],
        ['an unknown field', { status: 'published' }, [webp('logo.png')]],
    ])('refuses %s', async (_name, fields, images) => {
        expect((await upload(fields, images)).status).toBe(400);
        expect(f.put).not.toHaveBeenCalled();
    });

    it('refuses HTML that points at images saved for another design', async () => {
        const html = '<div class="background"><img src="{{base_url}}/api/storage/certificate-design-image?id=7f3a9c1e-2b4d-4c6e-8f00-123456789abc"></div>';
        const response = await upload({ html });
        expect(response.status).toBe(400);
        expect((await response.json()).problems).toEqual([expect.stringContaining('Use the image file names')]);
        expect(f.from).not.toHaveBeenCalled();
    });

    it('removes the stored images when the database refuses the design', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = { data: null, error: { code: '23514', message: 'secret detail' } };
        const response = await upload({}, [webp('logo.png')]);
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret');
        expect(f.remove).toHaveBeenCalledWith(f.put.mock.calls[0][0]);
    });

    it('keeps the stored images when it is unclear whether the design was saved', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = { data: null, error: { code: '', message: 'TypeError: fetch failed' } };
        expect((await upload({}, [webp('logo.png')])).status).toBe(500);
        expect(f.put).toHaveBeenCalledTimes(1);
        expect(f.remove).not.toHaveBeenCalled();
    });

    it('refuses a form larger than any design before reading it', async () => {
        const response = await upload({}, [], TOO_LARGE);
        expect(response.status).toBe(413);
        expect((await response.json()).error).toContain('at most 20 images of 2 MB');
        expect(f.put).not.toHaveBeenCalled();
        expect(f.from).not.toHaveBeenCalled();
    });
});

const one = (method: (request: Request, context: any) => Promise<Response>, body?: unknown, id = DESIGN) => method(
    new Request('http://localhost/api', body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
);
const found = (status = 'published', html = GOOD_HTML.replace('logo.png', 'data:image/png;base64,A')) => ({
    data: { id: DESIGN, name: 'Gold', status, html_template: html, labels: {} }, error: null,
});
const rule = (course: { title: string; deleted_at: string | null } | null, group: string | null) => ({
    course_id: course ? 'c-' + course.title : null, learner_group: group, courses: course,
});

describe('where a design is used', () => {
    it('lists defaults first, then courses by name, leaving out deleted courses', async () => {
        results.certificate_templates = found();
        // The defaults, then the rules whose course is not deleted.
        results.certificate_template_assignments = [
            { data: [rule(null, 'teacher'), rule(null, 'school_learner')], error: null },
            { data: [
                rule({ title: 'Python', deleted_at: null }, 'teacher'),
                rule({ title: 'AI Basics', deleted_at: null }, 'teacher'),
                rule({ title: 'AI Basics', deleted_at: null }, 'school_learner'),
            ], error: null },
        ];
        const response = await one(GET_ONE);
        expect((await response.json()).data.usage).toEqual([
            { courseId: null, courseName: null, group: 'school_learner' },
            { courseId: null, courseName: null, group: 'teacher' },
            { courseId: 'c-AI Basics', courseName: 'AI Basics', group: 'school_learner' },
            { courseId: 'c-AI Basics', courseName: 'AI Basics', group: 'teacher' },
            { courseId: 'c-Python', courseName: 'Python', group: 'teacher' },
        ]);
    });

    it('leaves out deleted courses in the database, so they never use up the rows a read returns', async () => {
        results.certificate_templates = found();
        results.certificate_template_assignments = { data: [], error: null };
        await one(GET_ONE);
        const filters = called('certificate_template_assignments', 'is').map((call) => call.args);
        expect(filters).toEqual([['course_id', null], ['courses.deleted_at', null]]);
        expect(called('certificate_template_assignments', 'select')[1].args[0]).toContain('courses!inner(');
    });

    it('answers 404 for a deleted design', async () => {
        results.certificate_templates = { data: null, error: null };
        expect((await one(GET_ONE)).status).toBe(404);
        expect(called('certificate_templates', 'neq')[0].args).toEqual(['status', 'retired']);
    });
});

describe('publish and rename', () => {
    it('publishes a draft, only if nobody changed it first, and records who did it', async () => {
        results.certificate_templates = [found('draft'), { data: [{ id: DESIGN }], error: null }];
        expect((await one(PATCH, { status: 'published' })).status).toBe(200);
        expect(called('certificate_templates', 'update')[0].args).toEqual([{ status: 'published' }]);
        expect(called('certificate_templates', 'eq').slice(-1)[0].args).toEqual(['status', 'draft']);
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'publish_certificate_template', 'Gold', { templateId: DESIGN });
    });

    it('never publishes a design that breaks the rules, or one already published', async () => {
        results.certificate_templates = found('draft', '<div class="background"><script>x</script></div>');
        expect((await one(PATCH, { status: 'published' })).status).toBe(409);
        results.certificate_templates = found('published');
        expect((await one(PATCH, { status: 'published' })).status).toBe(409);
        expect(called('certificate_templates', 'update')).toHaveLength(0);
    });

    it('renames a design, changing only its name', async () => {
        results.certificate_templates = [found('published'), { data: [{ id: DESIGN }], error: null }];
        expect((await one(PATCH, { name: '  Gold 2027 ' })).status).toBe(200);
        expect(called('certificate_templates', 'update')[0].args).toEqual([{ name: 'Gold 2027' }]);
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'rename_certificate_template', 'Gold 2027', { templateId: DESIGN, from: 'Gold' });
    });

    it.each([
        ['retiring (replaced by delete)', { status: 'retired' }, DESIGN],
        ['an empty name', { name: '  ' }, DESIGN],
        ['a name and a status together', { name: 'X', status: 'published' }, DESIGN],
        ['changing the HTML', { html_template: 'x' }, DESIGN],
        ['a bad id', { status: 'published' }, 'gold'],
    ])('rejects %s', async (_name, body, id) => {
        expect((await one(PATCH, body, id)).status).toBe(400);
        expect(f.from).not.toHaveBeenCalled();
    });
});

const OPENED = '2026-12-21T06:00:00.123456+00:00';
const OLD_IMAGE = '7f3a9c1e-2b4d-4c6e-8f00-123456789abc';
const sized = (inside: string, size = 'width:1200px;height:800px') => `<div class="background" style="${size}">${inside}</div>`;
const OLD_HTML = sized(`<img src="{{base_url}}/api/storage/certificate-design-image?id=${OLD_IMAGE}">`);
const draft = (changes = {}) => ({
    data: { id: DESIGN, name: 'Gold', status: 'draft', html_template: OLD_HTML, labels: {}, width: 1123, height: 794, updated_at: OPENED, ...changes }, error: null,
});
const edit = (fields: Record<string, string> = {}, images: File[] = [], id = DESIGN, headers: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ name: 'Gold', width: '1200', height: '800', updatedAt: OPENED, ...fields })) form.append(key, value);
    for (const image of images) form.append('images', image);
    return PUT(new Request('http://localhost/api', { method: 'PUT', body: form, headers }), { params: Promise.resolve({ id }) });
};
const DONE = { data: [{ id: DESIGN }], error: null };

describe('edit a draft', () => {
    const NEW_HTML = sized('<img src="logo.png">');
    const storesNothing = () => {
        expect(called('certificate_templates', 'update')).toHaveLength(0);
        expect(f.put).not.toHaveBeenCalled();
        expect(f.remove).not.toHaveBeenCalled();
    };

    it('changes only the name and size, only while it is the draft the admin opened, and records it', async () => {
        results.certificate_templates = [draft(), DONE];
        expect((await edit({ name: ' Gold 2027 ' })).status).toBe(200);
        expect(called('certificate_templates', 'update')[0].args).toEqual([{ name: 'Gold 2027', width: 1200, height: 800 }]);
        expect(called('certificate_templates', 'eq').slice(-3).map((call) => call.args)).toEqual([['id', DESIGN], ['status', 'draft'], ['updated_at', OPENED]]);
        expect(f.put).not.toHaveBeenCalled();
        expect(f.remove).not.toHaveBeenCalled();
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'edit_certificate_template', 'Gold 2027', {
            templateId: DESIGN, from: { name: 'Gold', width: 1123, height: 794 }, to: { name: 'Gold 2027', width: 1200, height: 800 }, htmlReplaced: false,
        });
    });

    it('replaces the HTML and images, removing the old images only after the design is saved', async () => {
        results.certificate_templates = [draft(), DONE];
        f.remove.mockImplementation(async () => { expect(called('certificate_templates', 'update')).toHaveLength(1); });
        expect((await edit({ html: NEW_HTML }, [webp('logo.png')])).status).toBe(200);
        const id = f.put.mock.calls[0][0].match(/^certificate-designs\/(.+)\.webp$/)[1];
        expect(called('certificate_templates', 'update')[0].args[0].html_template).toBe(sized(`<img src="{{base_url}}/api/storage/certificate-design-image?id=${id}">`));
        expect(f.remove.mock.calls).toEqual([[`certificate-designs/${OLD_IMAGE}.webp`]]);
        expect(f.audit.mock.calls[0][3].htmlReplaced).toBe(true);
    });

    it.each([
        ['too small', { width: '99' }], ['too large', { height: '8001' }], ['decimals', { width: '10.5' }], ['text', { width: 'wide' }],
        ['no name', { name: ' ' }], ['an unknown field', { status: 'published' }], ['no opened version', { updatedAt: '' }],
    ])('refuses %s', async (_name, fields) => {
        const response = await edit(fields as Record<string, string>);
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('Please give the design a name and a size between 100 and 8000 pixels.');
        expect(f.from).not.toHaveBeenCalled();
    });

    it('refuses a bad id, and images without new HTML', async () => {
        expect((await edit({}, [], 'gold')).status).toBe(400);
        const response = await edit({}, [webp('logo.png')]);
        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('Images can only be added with a new HTML file.');
        expect(f.from).not.toHaveBeenCalled();
    });

    it.each([
        ['a size that does not match the saved HTML', { width: '1123', height: '794' }, 'This design is 1200 × 800 px'],
        ['a size that does not match the new HTML', { html: sized('x', 'width:500px;height:400px') }, 'is 500 × 400 px'],
        ['new HTML without a fixed size', { html: sized('x', 'width:100%') }, 'needs one fixed width and height'],
        ['unsafe new HTML', { html: sized('<script>x</script>') }, 'The <script> tag is not allowed.'],
        ['new HTML naming a saved image', { html: OLD_HTML }, 'Use the image file names'],
        ['new HTML with a missing image', { html: NEW_HTML }, 'The image "logo.png" was not uploaded'],
    ])('refuses %s', async (_name, fields, problem) => {
        results.certificate_templates = draft();
        const response = await edit(fields as Record<string, string>);
        expect(response.status).toBe(400);
        const body = await response.json();
        expect(body.error).toBe('This design cannot be saved yet.');
        expect(body.problems.join(' ')).toContain(problem);
        storesNothing();
    });

    it('refuses a file that is not really an image', async () => {
        results.certificate_templates = draft();
        const response = await edit({ html: NEW_HTML }, [new File(['<svg onload=x>'], 'logo.png')]);
        expect(response.status).toBe(400);
        expect((await response.json()).error).toContain('could not be read');
        storesNothing();
    });

    it.each([
        ['published', draft({ status: 'published' }), 409, 'Published designs cannot be changed. Upload a new design instead.'],
        ['changed since it was opened', draft({ updated_at: '2026-12-21T07:00:00+00:00' }), 409, 'This design was just changed by someone else. Please refresh.'],
        ['deleted', { data: null, error: null }, 404, 'Design not found'],
    ])('refuses a design that is %s', async (_name, saved, status, error) => {
        results.certificate_templates = saved;
        const response = await edit();
        expect(response.status).toBe(status);
        expect((await response.json()).error).toBe(error);
        storesNothing();
    });

    it.each([
        ['someone else saves first', { data: [], error: null }, 409],
        ['the database refuses it', { data: null, error: { code: '23514', message: 'secret detail' } }, 500],
    ])('removes the new images and keeps the old ones when %s', async (_name, result, status) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = [draft(), result];
        const response = await edit({ html: NEW_HTML }, [webp('logo.png')]);
        expect(response.status).toBe(status);
        expect(await response.text()).not.toContain('secret');
        expect(f.remove.mock.calls).toEqual([[f.put.mock.calls[0][0]]]);
        expect(f.audit).not.toHaveBeenCalled();
    });

    it('keeps the new images when it is unclear whether the edit was saved', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = [draft(), { data: null, error: { code: '', message: 'TypeError: fetch failed' } }];
        expect((await edit({ html: NEW_HTML }, [webp('logo.png')])).status).toBe(500);
        expect(f.put).toHaveBeenCalledTimes(1);
        expect(f.remove).not.toHaveBeenCalled(); // neither the new images nor the old ones
    });

    it('refuses a form larger than any design before reading it', async () => {
        const response = await edit({}, [], DESIGN, TOO_LARGE);
        expect(response.status).toBe(413);
        expect(f.from).not.toHaveBeenCalled();
    });

    it('changes nothing when an image cannot be stored', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = draft();
        f.put.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('secret detail'));
        const response = await edit({ html: sized('<img src="a.png"><img src="b.png">') }, [webp('a.png'), webp('b.png')]);
        expect(response.status).toBe(500);
        expect(f.remove.mock.calls).toEqual([[f.put.mock.calls[0][0]]]);
        expect(called('certificate_templates', 'update')).toHaveLength(0);
    });

    it('answers 401 when not logged in', async () => {
        f.auth.mockResolvedValue({ user: null, error: new Response(null, { status: 401 }) });
        expect((await edit()).status).toBe(401);
    });
});

describe('delete', () => {
    const IMAGE = '7f3a9c1e-2b4d-4c6e-8f00-123456789abc';
    const uploaded = GOOD_HTML.replace('logo.png', `{{base_url}}/api/storage/certificate-design-image?id=${IMAGE}`);

    it('refuses while courses or defaults use the design, and says which', async () => {
        results.certificate_templates = found();
        results.certificate_template_assignments = [
            { data: [], error: null },
            { data: [rule({ title: 'Python', deleted_at: null }, 'teacher')], error: null },
        ];
        const response = await one(DELETE);
        expect(response.status).toBe(409);
        expect((await response.json()).usage).toEqual([{ courseId: 'c-Python', courseName: 'Python', group: 'teacher' }]);
        expect(called('certificate_templates', 'delete')).toHaveLength(0);
    });

    it('deletes an unused design and its images, and records who did it', async () => {
        results.certificate_templates = [found('published', uploaded), { error: null }];
        results.certificate_template_assignments = { data: [], error: null };
        expect((await one(DELETE)).status).toBe(200);
        expect(called('certificate_templates', 'delete')).toHaveLength(1);
        expect(f.remove).toHaveBeenCalledWith(`certificate-designs/${IMAGE}.webp`);
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'delete_certificate_template', 'Gold', { templateId: DESIGN, hidden: false });
    });

    it('hides the design instead when issued certificates still point to it, keeping its images', async () => {
        results.certificate_templates = [found('published', uploaded), { error: { code: '23503' } }, { error: null }];
        results.certificate_template_assignments = { data: [], error: null };
        expect((await one(DELETE)).status).toBe(200);
        expect(called('certificate_templates', 'update')[0].args).toEqual([{ status: 'retired' }]);
        expect(f.remove).not.toHaveBeenCalled();
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'delete_certificate_template', 'Gold', { templateId: DESIGN, hidden: true });
    });

    it('answers 404 for a design that is already deleted', async () => {
        results.certificate_templates = { data: null, error: null };
        expect((await one(DELETE)).status).toBe(404);
    });

    it('hides database details when deleting fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = [found(), { error: { code: 'XX000', message: 'secret detail' } }];
        results.certificate_template_assignments = { data: [], error: null };
        const response = await one(DELETE);
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret');
    });
});

it('lets only admins in', async () => {
    f.auth.mockResolvedValue({ user: null, error: new Response(null, { status: 403 }) });
    expect((await GET(new Request('http://localhost/api'))).status).toBe(403);
    expect((await upload({}, [webp('logo.png')])).status).toBe(403);
    expect((await one(GET_ONE)).status).toBe(403);
    expect((await one(PATCH, { status: 'published' })).status).toBe(403);
    expect((await one(DELETE)).status).toBe(403);
    expect((await edit()).status).toBe(403);
    expect(f.auth).toHaveBeenCalledWith(expect.anything(), ['super_admin', 'admin', 'rm_admin']);
    expect(f.from).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
});
