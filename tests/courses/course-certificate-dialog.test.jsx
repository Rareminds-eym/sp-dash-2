// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('next/link', () => ({ default: ({ href, children, className }) => <a href={href} className={className}>{children}</a> }));
// Radix Select needs browser layout, so a native select stands in for it.
vi.mock('@/components/ui/select', () => ({
    Select: ({ value, onValueChange, children }) => <select value={value} onChange={(e) => onValueChange(e.target.value)}>{children}</select>,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }) => children,
    SelectItem: ({ value, children }) => <option value={value}>{children}</option>,
}));
import { CourseCertificateDialog } from '@/components/pages/course-management/CourseCertificateDialog';

const design = (id, name) => ({ id, name, status: 'published', width: 100, height: 70, labels: {}, html_template: `<p>${name}</p>` });
const data = { courseType: 'course', templates: [design('blue', 'Blue'), design('gold', 'Gold')],
    courseRules: {}, defaultRules: { school_learner: 'blue', teacher: 'gold' } };
const reply = (body, ok = true) => Promise.resolve({ ok, json: async () => body });

let root;
let onOpenChange;
const show = async () => {
    onOpenChange = vi.fn();
    await act(async () => root.render(<CourseCertificateDialog course={{ id: 'c1', name: 'River' }} open onOpenChange={onOpenChange} />));
};
const selects = () => [...document.querySelectorAll('select')]; // school, college, teacher
const choose = (index, value) => act(async () => {
    selects()[index].value = value;
    selects()[index].dispatchEvent(new Event('change', { bubbles: true }));
});
const button = (text) => [...document.querySelectorAll('button')].find((item) => item.textContent === text);

beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    vi.stubGlobal('ResizeObserver', class {
        constructor(callback) { this.callback = callback; }
        observe(box) { Object.defineProperty(box, 'clientWidth', { value: 50 }); this.callback(); }
        disconnect() {}
    });
    toast.mockClear();
    root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
    await act(async () => root.unmount());
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
});

describe('course certificate window', () => {
    it('shows only the learner types, each with its default design', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        expect(selects()).toHaveLength(3);
        expect(document.body.textContent).not.toContain('Everyone');
        expect(selects().map((select) => select.options[0].textContent)).toEqual(['Default: Blue', 'Default: No certificate', 'Default: Gold']);
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toBe('<p>Blue</p>'); // school learner's default
    });

    it('says when a learner type gets no certificate, pointing to the defaults page', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        await choose(1, 'default');
        expect(document.querySelector('iframe')).toBeNull();
        expect(document.body.textContent).toContain('No certificate is set for this learner type');
        expect(document.querySelector('a').getAttribute('href')).toBe('/course-management/certificates');
    });

    it('previews the chosen design inside a frame that cannot run scripts', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        await choose(1, 'gold');
        const frame = document.querySelector('iframe');
        expect(frame.getAttribute('srcdoc')).toBe('<p>Gold</p>');
        expect(frame.getAttribute('sandbox')).toBe('');
        expect(frame.style.transform).toBe('scale(0.5)'); // 50px of space for a 100px wide design
    });

    it('sends only the changed rows and closes', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { ...data, courseRules: { school_learner: 'blue', teacher: 'gold' } } })));
        await show();
        expect(button('Save').disabled).toBe(true);
        await choose(2, 'default');
        await act(async () => button('Save').click());
        expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ rules: [{ group: 'teacher', templateId: null }] });
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('stays open with the choices kept when saving fails', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => (options.method ? reply({ error: 'Try later' }, false) : reply({ data }))));
        await show();
        await choose(1, 'gold');
        await act(async () => button('Save').click());
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Try later', variant: 'destructive' }));
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(selects()[1].value).toBe('gold');
    });

    it('shows the error when certificates cannot be loaded', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'Something went wrong' }, false)));
        await show();
        expect(document.querySelector('[role="alert"]').textContent).toBe('Something went wrong');
        expect(button('Save').disabled).toBe(true);
    });

    it('loads the certificates again when Retry is clicked', async () => {
        vi.stubGlobal('fetch', vi.fn()
            .mockImplementationOnce(() => reply({ error: 'Something went wrong' }, false))
            .mockImplementation(() => reply({ data })));
        await show();
        await act(async () => button('Retry').click());
        expect(document.querySelector('[role="alert"]')).toBeNull();
        expect(selects()).toHaveLength(3);
    });

    it.each([
        ['the server is unreachable', () => Promise.reject(new TypeError('Failed to fetch'))],
        ['the reply is not JSON', () => Promise.resolve({ ok: false, json: () => Promise.reject(new SyntaxError("Unexpected token '<'")) })],
    ])('shows a plain message when %s', async (_case, response) => {
        vi.stubGlobal('fetch', vi.fn(response));
        await show();
        expect(document.querySelector('[role="alert"]').textContent).toBe('Could not load certificates. Please try again.');
    });
});
