import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ from: vi.fn(), audit: vi.fn(), auth: vi.fn() }));
vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: f.from } }));
vi.mock('@/lib/middleware/sso-auth', () => ({ authenticateSSORequest: f.auth }));
vi.mock('@/lib/services/auditService', () => ({ logAudit: f.audit }));
import { GET, PUT } from '@/app/api/courses/bulk-certificate/route';

const id = (n: number) => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BLUE = 'b0000000-0000-4000-8000-000000000001';
const ADMIN = 'c0000000-0000-4000-8000-000000000001';

type Result = { data: unknown; error: unknown };
let results: Record<string, Result>;
let deletedCourse: string | null; // a selected course that no longer exists
let calls: Array<{ table: string; method: string; args: any[] }>;
const called = (table: string, method: string) => calls.filter((call) => call.table === table && call.method === method);

beforeEach(() => {
    vi.clearAllMocks();
    calls = [];
    deletedCourse = null;
    results = {
        certificate_templates: { data: [{ id: BLUE }], error: null },
        certificate_template_assignments: { data: null, error: null },
    };
    f.auth.mockResolvedValue({ user: { id: ADMIN }, error: null });
    // Every query method returns the query itself. Courses reply with the ids asked for, so each part finds its own courses.
    f.from.mockImplementation((table: string) => {
        let asked: string[] = [];
        const query: any = new Proxy({}, {
            get: (_target, method: string) => method === 'then'
                ? (resolve: (value: Result) => void) => resolve(table === 'courses'
                    ? { data: asked.filter((course) => course !== deletedCourse).map((course) => ({ course_id: course })), error: null }
                    : results[table])
                : (...args: any[]) => {
                    calls.push({ table, method, args });
                    if (method === 'in' && args[0] === 'course_id') asked = args[1];
                    return query;
                },
        });
        return query;
    });
});

const put = (body: unknown) => PUT(new Request('http://localhost/api', { method: 'PUT', body: JSON.stringify(body) }));

describe('bulk course certificate API', () => {
    it('lists the designs that are not drafts, with the default rules', async () => {
        results.certificate_template_assignments.data = [
            { learner_group: 'school_learner', template_id: BLUE }, { learner_group: 'teacher', template_id: ADMIN },
        ];
        const response = await GET(new Request('http://localhost/api'));
        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({ templates: [{ id: BLUE }], defaultRules: { school_learner: BLUE, teacher: ADMIN } });
        expect(called('certificate_templates', 'neq')[0].args).toEqual(['status', 'draft']);
        expect(called('certificate_template_assignments', 'is')[0].args).toEqual(['course_id', null]);
    });

    it('gives every selected course the chosen design and removes rules set back to default', async () => {
        const rules = [{ group: 'teacher', templateId: BLUE }, { group: 'school_learner', templateId: null }];
        expect((await put({ courseIds: [id(1), id(2), id(1)], rules })).status).toBe(200);
        expect(called('certificate_template_assignments', 'upsert')[0].args).toEqual([[
            { course_id: id(1), learner_group: 'teacher', template_id: BLUE, updated_by: ADMIN },
            { course_id: id(2), learner_group: 'teacher', template_id: BLUE, updated_by: ADMIN },
        ], { onConflict: 'course_id,learner_group' }]);
        // The delete must stay limited to the selected courses: without it, the default rules would go too.
        expect(called('certificate_template_assignments', 'in')[0].args).toEqual(['course_id', [id(1), id(2)]]);
        expect(called('certificate_template_assignments', 'or')[0].args).toEqual(['learner_group.in.(school_learner)']);
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'bulk_update_course_certificate', '2 courses', { courseIds: [id(1), id(2)], rules });
    });

    it.each([BLUE, null])('refuses an Everyone rule (%s): certificates are set per learner type', async (templateId) => {
        expect((await put({ courseIds: [id(1)], rules: [{ group: 'everyone', templateId }] })).status).toBe(400);
        expect(f.from).not.toHaveBeenCalled();
    });

    it('sends a long selection in parts of at most 200 courses', async () => {
        const courseIds = Array.from({ length: 450 }, (_, n) => id(n));
        expect((await put({ courseIds, rules: [{ group: 'college_learner', templateId: BLUE }] })).status).toBe(200);
        const upserts = called('certificate_template_assignments', 'upsert').map((call) => call.args[0].length);
        expect(upserts).toEqual([200, 200, 50]);
        expect(called('courses', 'in').every((call) => call.args[1].length <= 200)).toBe(true);
    });

    it.each([
        ['no courses', { courseIds: [], rules: [{ group: 'teacher', templateId: BLUE }] }],
        ['more than 1000 courses', { courseIds: Array.from({ length: 1001 }, (_, n) => id(n)), rules: [{ group: 'teacher', templateId: BLUE }] }],
        ['a bad course id', { courseIds: ['1),course_id.not.is.null'], rules: [{ group: 'teacher', templateId: BLUE }] }],
        ['no rules', { courseIds: [id(1)], rules: [] }],
        ['an unknown learner type', { courseIds: [id(1)], rules: [{ group: '100k_learner', templateId: BLUE }] }],
        ['an extra field', { courseIds: [id(1)], rules: [{ group: 'teacher', templateId: BLUE }], all: true }],
    ])('rejects %s', async (_name, body) => {
        expect((await put(body)).status).toBe(400);
        expect(f.from).not.toHaveBeenCalled();
    });

    it('changes nothing when a selected course no longer exists', async () => {
        deletedCourse = id(2);
        const response = await put({ courseIds: [id(1), id(2)], rules: [{ group: 'teacher', templateId: BLUE }] });
        expect(response.status).toBe(404);
        expect((await response.json()).error).toContain('Some selected courses no longer exist');
        expect(called('certificate_template_assignments', 'upsert')).toHaveLength(0);
    });

    it('changes nothing when a design is not published', async () => {
        results.certificate_templates.data = [];
        expect((await put({ courseIds: [id(1)], rules: [{ group: 'teacher', templateId: BLUE }] })).status).toBe(409);
        expect(called('certificate_template_assignments', 'upsert')).toHaveLength(0);
    });

    it('hides database details when saving fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_template_assignments.error = { message: 'secret table detail' };
        const response = await put({ courseIds: [id(1)], rules: [{ group: 'teacher', templateId: BLUE }] });
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret');
        expect(f.audit).not.toHaveBeenCalled();
    });

    it('lets only admins in', async () => {
        f.auth.mockResolvedValue({ user: null, error: new Response(null, { status: 403 }) });
        expect((await GET(new Request('http://localhost/api'))).status).toBe(403);
        expect((await put({ courseIds: [id(1)], rules: [{ group: 'teacher', templateId: BLUE }] })).status).toBe(403);
        expect(f.auth).toHaveBeenCalledWith(expect.anything(), ['super_admin', 'admin', 'rm_admin']);
        expect(f.from).not.toHaveBeenCalled();
    });
});
