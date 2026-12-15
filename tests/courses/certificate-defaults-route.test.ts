import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ from: vi.fn(), audit: vi.fn(), auth: vi.fn() }));
vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: f.from } }));
vi.mock('@/lib/middleware/sso-auth', () => ({ authenticateSSORequest: f.auth }));
vi.mock('@/lib/services/auditService', () => ({ logAudit: f.audit }));
import { GET, PUT } from '@/app/api/certificates/defaults/route';

const BLUE = 'b0000000-0000-4000-8000-000000000001';
const GOLD = 'b0000000-0000-4000-8000-000000000002';
const ADMIN = 'c0000000-0000-4000-8000-000000000001';

type Result = { data: unknown; error: unknown };
let results: Record<string, Result>;
let calls: Array<{ table: string; method: string; args: any[] }>;
const called = (table: string, method: string) => calls.filter((call) => call.table === table && call.method === method);

beforeEach(() => {
    vi.clearAllMocks();
    calls = [];
    results = {
        certificate_templates: { data: [{ id: BLUE }, { id: GOLD }], error: null },
        certificate_template_assignments: { data: [], error: null },
    };
    f.auth.mockResolvedValue({ user: { id: ADMIN }, error: null });
    // Every query method returns the query itself; awaiting it gives that table's result.
    f.from.mockImplementation((table: string) => {
        const query: any = new Proxy({}, {
            get: (_target, method: string) => method === 'then'
                ? (resolve: (value: Result) => void) => resolve(results[table])
                : (...args: any[]) => { calls.push({ table, method, args }); return query; },
        });
        return query;
    });
});

const put = (body: unknown) => PUT(new Request('http://localhost/api', { method: 'PUT', body: JSON.stringify(body) }));

describe('default certificates API', () => {
    it('returns the designs and only the default rules', async () => {
        results.certificate_template_assignments.data = [
            { learner_group: null, template_id: BLUE }, { learner_group: 'teacher', template_id: GOLD },
        ];
        const response = await GET(new Request('http://localhost/api'));
        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            templates: [{ id: BLUE }, { id: GOLD }], defaultRules: { everyone: BLUE, teacher: GOLD },
        });
        expect(called('certificate_template_assignments', 'is')[0].args).toEqual(['course_id', null]);
    });

    it('saves defaults with no course, removes a learner type default, and records who did it', async () => {
        results.certificate_templates.data = [{ id: GOLD }]; // GOLD is published
        const rules = [{ group: 'school_learner', templateId: GOLD }, { group: 'teacher', templateId: null }];
        expect((await put({ rules })).status).toBe(200);
        expect(called('certificate_template_assignments', 'upsert')[0].args).toEqual([[
            { course_id: null, learner_group: 'school_learner', template_id: GOLD, updated_by: ADMIN },
        ], { onConflict: 'course_id,learner_group' }]);
        // The delete must stay limited to the defaults: without it, every course's own rules would go too.
        expect(called('certificate_template_assignments', 'is')[0].args).toEqual(['course_id', null]);
        expect(called('certificate_template_assignments', 'or')[0].args).toEqual(['learner_group.in.(teacher)']);
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'update_default_certificates', 'all courses', { rules });
    });

    it('saves the backup default (no learner type), used when a learner type has no default', async () => {
        results.certificate_templates.data = [{ id: GOLD }];
        expect((await put({ rules: [{ group: 'everyone', templateId: GOLD }] })).status).toBe(200);
        expect(called('certificate_template_assignments', 'upsert')[0].args[0]).toEqual([
            { course_id: null, learner_group: null, template_id: GOLD, updated_by: ADMIN },
        ]);
    });

    it('removes only the backup default when it is cleared', async () => {
        results.certificate_templates.data = []; // nothing to save, so no designs are looked up
        expect((await put({ rules: [{ group: 'everyone', templateId: null }] })).status).toBe(200);
        expect(called('certificate_template_assignments', 'is')[0].args).toEqual(['course_id', null]);
        expect(called('certificate_template_assignments', 'or')[0].args).toEqual(['learner_group.is.null']);
    });

    it.each([
        ['no rules', { rules: [] }],
        ['an unknown learner type', { rules: [{ group: 'x),course_id.not.is.null', templateId: null }] }],
        ['a bad design id', { rules: [{ group: 'teacher', templateId: 'gold' }] }],
        ['an extra field', { rules: [{ group: 'teacher', templateId: GOLD }], courseId: BLUE }],
    ])('rejects %s', async (_name, body) => {
        expect((await put(body)).status).toBe(400);
        expect(f.from).not.toHaveBeenCalled();
    });

    it('changes nothing when a design is not published', async () => {
        results.certificate_templates.data = [];
        expect((await put({ rules: [{ group: 'teacher', templateId: GOLD }] })).status).toBe(409);
        expect(called('certificate_template_assignments', 'upsert')).toHaveLength(0);
    });

    it('hides database details when saving fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_templates.data = [{ id: GOLD }];
        results.certificate_template_assignments.error = { message: 'secret table detail' };
        const response = await put({ rules: [{ group: 'teacher', templateId: GOLD }] });
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret');
        expect(f.audit).not.toHaveBeenCalled();
    });

    it('lets only admins in', async () => {
        f.auth.mockResolvedValue({ user: null, error: new Response(null, { status: 403 }) });
        expect((await GET(new Request('http://localhost/api'))).status).toBe(403);
        expect((await put({ rules: [{ group: 'teacher', templateId: GOLD }] })).status).toBe(403);
        expect(f.auth).toHaveBeenCalledWith(expect.anything(), ['super_admin', 'admin', 'rm_admin']);
        expect(f.from).not.toHaveBeenCalled();
    });
});
