import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ from: vi.fn(), audit: vi.fn(), auth: vi.fn() }));
vi.mock('@/lib/supabase-admin', () => ({ supabaseAdmin: { from: f.from } }));
vi.mock('@/lib/middleware/sso-auth', () => ({ authenticateSSORequest: f.auth }));
vi.mock('@/lib/services/auditService', () => ({ logAudit: f.audit }));
import { GET, PUT } from '@/app/api/courses/[id]/certificate/route';

const COURSE = 'a0000000-0000-4000-8000-000000000001';
const BLUE = 'b0000000-0000-4000-8000-000000000001';
const ADMIN = 'c0000000-0000-4000-8000-000000000001';

type Result = { data: unknown; error: unknown };
let results: Record<string, Result>;
let calls: Array<{ table: string; method: string; args: any[] }>;
const called = (table: string, method: string) => calls.filter((call) => call.table === table && call.method === method);

beforeEach(() => {
    vi.clearAllMocks();
    calls = [];
    results = {
        courses: { data: [{ course_id: COURSE, course_type: 'webinar' }], error: null },
        certificate_templates: { data: [{ id: BLUE }], error: null },
        certificate_template_assignments: { data: [], error: null },
    };
    f.auth.mockResolvedValue({ user: { id: ADMIN }, error: null });
    // Every query method returns the query itself; awaiting it gives that table's result (its first row after maybeSingle).
    f.from.mockImplementation((table: string) => {
        let single = false;
        const query: any = new Proxy({}, {
            get: (_target, method: string) => method === 'then'
                ? (resolve: (value: Result) => void) => resolve(single
                    ? { ...results[table], data: (results[table].data as unknown[])[0] ?? null }
                    : results[table])
                : (...args: any[]) => { calls.push({ table, method, args }); single ||= method === 'maybeSingle'; return query; },
        });
        return query;
    });
});

const context = (id = COURSE) => ({ params: Promise.resolve({ id }) });
const get = (id?: string) => GET(new Request('http://localhost/api'), context(id));
const put = (body: unknown) => PUT(new Request('http://localhost/api', { method: 'PUT', body: JSON.stringify(body) }), context());

describe('course certificate API', () => {
    it('returns the designs with the course rules and default rules kept apart', async () => {
        results.certificate_template_assignments.data = [
            { course_id: null, learner_group: 'school_learner', template_id: BLUE },
            { course_id: COURSE, learner_group: 'teacher', template_id: ADMIN },
        ];
        const response = await get();
        expect(response.status).toBe(200);
        expect((await response.json()).data).toEqual({
            courseType: 'webinar', templates: [{ id: BLUE }], courseRules: { teacher: ADMIN }, defaultRules: { school_learner: BLUE },
        });
    });

    it('saves chosen designs, removes the ones set back to default, and records who did it', async () => {
        const rules = [
            { group: 'school_learner', templateId: BLUE }, { group: 'teacher', templateId: BLUE }, { group: 'college_learner', templateId: null },
        ];
        expect((await put({ rules })).status).toBe(200);
        expect(called('certificate_template_assignments', 'upsert')[0].args).toEqual([[
            { course_id: COURSE, learner_group: 'school_learner', template_id: BLUE, updated_by: ADMIN },
            { course_id: COURSE, learner_group: 'teacher', template_id: BLUE, updated_by: ADMIN },
        ], { onConflict: 'course_id,learner_group' }]);
        // The delete must stay limited to this course: without it, the default rules would go too.
        expect(called('certificate_template_assignments', 'in').map((call) => call.args)).toEqual([['course_id', [COURSE]]]);
        expect(called('certificate_template_assignments', 'or')[0].args).toEqual(['learner_group.in.(college_learner)']);
        expect(f.audit).toHaveBeenCalledWith(ADMIN, 'update_course_certificate', COURSE, { rules });
    });

    it.each([BLUE, null])('refuses an Everyone rule (%s): certificates are set per learner type', async (templateId) => {
        expect((await put({ rules: [{ group: 'everyone', templateId }] })).status).toBe(400);
        expect(f.from).not.toHaveBeenCalled();
    });

    it.each([
        ['no rules', { rules: [] }],
        ['an unknown learner type', { rules: [{ group: 'x),course_id.is.null', templateId: null }] }],
        ['a removed group (events use course rules)', { rules: [{ group: '100k_learner', templateId: BLUE }] }],
        ['the educator group, which no learner has', { rules: [{ group: 'educator', templateId: BLUE }] }],
        ['a bad design id', { rules: [{ group: 'teacher', templateId: 'blue' }] }],
        ['the same learner type twice', { rules: [{ group: 'teacher', templateId: BLUE }, { group: 'teacher', templateId: null }] }],
    ])('rejects %s', async (_name, body) => {
        expect((await put(body)).status).toBe(400);
        expect(f.from).not.toHaveBeenCalled();
    });

    it('rejects a design that is not published', async () => {
        results.certificate_templates.data = [];
        expect((await put({ rules: [{ group: 'teacher', templateId: BLUE }] })).status).toBe(409);
        expect(called('certificate_template_assignments', 'upsert')).toHaveLength(0);
    });

    it('returns 400 for a bad course id and 404 for a missing course', async () => {
        expect((await get('1,course_id.not.is.null')).status).toBe(400);
        results.courses.data = [];
        expect((await get()).status).toBe(404);
        expect((await put({ rules: [{ group: 'teacher', templateId: BLUE }] })).status).toBe(404);
    });

    it('says the design is no longer available when it is deleted while saving', async () => {
        results.certificate_template_assignments.error = { code: '23503', message: 'foreign key' };
        const response = await put({ rules: [{ group: 'teacher', templateId: BLUE }] });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toContain('no longer available');
        expect(f.audit).not.toHaveBeenCalled();
    });

    it('hides database details when saving fails', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        results.certificate_template_assignments.error = { message: 'secret table detail' };
        const response = await put({ rules: [{ group: 'teacher', templateId: BLUE }] });
        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret');
        expect(f.audit).not.toHaveBeenCalled();
    });

    it('lets only admins in', async () => {
        f.auth.mockResolvedValue({ user: null, error: new Response(null, { status: 403 }) });
        expect((await get()).status).toBe(403);
        expect((await put({ rules: [{ group: 'teacher', templateId: BLUE }] })).status).toBe(403);
        expect(f.auth).toHaveBeenCalledWith(expect.anything(), ['super_admin', 'admin', 'rm_admin']);
        expect(f.from).not.toHaveBeenCalled();
    });
});
