import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ from: vi.fn(), audit: vi.fn(), auth: vi.fn(), put: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: f.from } }));
vi.mock('@/lib/middleware/sso-auth', () => ({ authenticateSSORequest: f.auth }));
vi.mock('@/lib/services/auditService', () => ({ logAudit: f.audit }));
vi.mock('@/lib/services/course-assets-r2', () => ({ getSharedAssetsBucket: async () => ({ put: f.put, delete: f.remove }) }));
import { GET, POST } from '@/app/api/certificates/templates/route';
import { PATCH } from '@/app/api/certificates/templates/[id]/route';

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
const upload = (fields: Record<string, string>, images: File[] = []) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ name: 'Gold Seal', width: '1123', height: '794', html: GOOD_HTML, ...fields })) form.append(key, value);
    for (const image of images) form.append('images', image);
    return POST(new Request('http://localhost/api', { method: 'POST', body: form }));
};
const patch = (body: unknown, id = DESIGN) => PATCH(
    new Request('http://localhost/api', { method: 'PATCH', body: JSON.stringify(body) }),
    { params: Promise.resolve({ id }) },
);

describe('certificate designs list', () => {
    it('returns every design with how many settings use it', async () => {
        results.certificate_templates = { data: [{ id: DESIGN, name: 'Gold' }, { id: 'other', name: 'Blue' }], error: null };
        results.certificate_template_assignments = [{ count: 3, error: null }, { count: 0, error: null }];
        const response = await GET(new Request('http://localhost/api'));
        expect((await response.json()).data.templates).toEqual([
            { id: DESIGN, name: 'Gold', usedBy: 3 }, { id: 'other', name: 'Blue', usedBy: 0 },
        ]);
        expect(called('certificate_template_assignments', 'eq')[0].args).toEqual(['template_id', DESIGN]);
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

    it('removes the stored images when the design cannot be saved', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates = { data: null, error: { message: 'secret detail' } };
        const response = await upload({}, [webp('logo.png')]);
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret');
        expect(f.remove).toHaveBeenCalledWith(f.put.mock.calls[0][0]);
    });
});

describe('certificate design status', () => {
    const found = (status: string, html = GOOD_HTML.replace('logo.png', 'data:image/png;base64,A')) => ({
        data: { id: DESIGN, name: 'Gold', status, html_template: html, labels: {} }, error: null,
    });

    it('publishes a draft, only if nobody changed it first, and records who did it', async () => {
        results.certificate_templates = [found('draft'), { data: [{ id: DESIGN }], error: null }];
        expect((await patch({ status: 'published' })).status).toBe(200);
        expect(called('certificate_templates', 'update')[0].args).toEqual([{ status: 'published' }]);
        expect(called('certificate_templates', 'eq').slice(-1)[0].args).toEqual(['status', 'draft']);
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'update_certificate_template_status', 'Gold', { templateId: DESIGN, status: 'published' });
    });

    it('never publishes a design that breaks the rules', async () => {
        results.certificate_templates = found('draft', '<div class="background"><script>x</script></div>');
        expect((await patch({ status: 'published' })).status).toBe(409);
        expect(called('certificate_templates', 'update')).toHaveLength(0);
    });

    it('refuses to retire a design that certificate settings still use', async () => {
        results.certificate_templates = found('published');
        results.certificate_template_assignments = { count: 2, error: null };
        const response = await patch({ status: 'retired' });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toContain('used by 2 certificate setting(s)');
        expect(called('certificate_templates', 'update')).toHaveLength(0);
    });

    it('retires an unused design', async () => {
        results.certificate_templates = [found('published'), { data: [{ id: DESIGN }], error: null }];
        expect((await patch({ status: 'retired' })).status).toBe(200);
    });

    it.each([
        ['retire a draft', 'draft', 'retired', 409],
        ['publish a published design', 'published', 'published', 409],
    ])('cannot %s', async (_name, current, status, code) => {
        results.certificate_templates = found(current);
        expect((await patch({ status })).status).toBe(code);
    });

    it('explains when another version of the design is already published', async () => {
        results.certificate_templates = [found('retired'), { data: null, error: { code: '23505' } }];
        expect((await patch({ status: 'published' })).status).toBe(409);
    });

    it.each([
        ['an unknown status', { status: 'draft' }, DESIGN],
        ['an extra field', { status: 'published', html_template: 'x' }, DESIGN],
        ['a bad id', { status: 'published' }, 'gold'],
    ])('rejects %s', async (_name, body, id) => {
        expect((await patch(body, id)).status).toBe(400);
        expect(f.from).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing design', async () => {
        results.certificate_templates = { data: null, error: null };
        expect((await patch({ status: 'published' })).status).toBe(404);
    });
});

it('lets only admins in', async () => {
    f.auth.mockResolvedValue({ user: null, error: new Response(null, { status: 403 }) });
    expect((await GET(new Request('http://localhost/api'))).status).toBe(403);
    expect((await upload({}, [webp('logo.png')])).status).toBe(403);
    expect((await patch({ status: 'published' })).status).toBe(403);
    expect(f.auth).toHaveBeenCalledWith(expect.anything(), ['super_admin', 'admin', 'rm_admin']);
    expect(f.from).not.toHaveBeenCalled();
    expect(f.put).not.toHaveBeenCalled();
});
