// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
// Radix Select needs browser layout, so a native select stands in for it.
vi.mock('@/components/ui/select', () => ({
    Select: ({ value, onValueChange, children }) => <select value={value} onChange={(e) => onValueChange(e.target.value)}>{children}</select>,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }) => children,
    SelectItem: ({ value, children }) => <option value={value}>{children}</option>,
}));
import { BulkCertificateDialog } from '@/components/pages/course-management/BulkCertificateDialog';

const design = (id, name, status = 'published') => ({ id, name, status, width: 100, height: 70, labels: {}, html_template: `<p>${name} {{course_name}}</p>` });
const data = {
    templates: [design('blue', 'Blue'), design('gold', 'Gold'), design('old', 'Old', 'retired')],
    defaultRules: { everyone: 'blue', teacher: 'gold' },
};
const reply = (body, ok = true) => Promise.resolve({ ok, json: async () => body });

let root;
let onOpenChange;
let onSaved;
const show = async () => {
    onOpenChange = vi.fn();
    onSaved = vi.fn();
    await act(async () => root.render(
        <BulkCertificateDialog courseIds={['c1', 'c2']} open onOpenChange={onOpenChange} onSaved={onSaved} />,
    ));
};
const selects = () => [...document.querySelectorAll('select')]; // everyone, school, college, teacher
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

describe('bulk certificate window', () => {
    it('starts with every learner type on "Keep as is", so Save is off', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        expect(selects().map((select) => select.value)).toEqual(['keep', 'keep', 'keep', 'keep']);
        expect(button('Save for 2 course(s)').disabled).toBe(true);
        expect(document.body.textContent).toContain('Each course keeps the certificate it has now.');
    });

    it('names and previews the default, and only offers published designs', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        expect([...selects()[3].options].map((option) => option.textContent)).toEqual(['Keep as is', 'Use default: Gold', 'Blue', 'Gold']);
        expect(selects()[1].options[1].textContent).toBe('Use default: Blue'); // school learner has no default, so Everyone's
        await choose(3, 'default');
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toBe('<p>Gold Sample Course</p>');
        // Everyone is kept as is, so a course with its own Everyone design would use that instead.
        expect(document.body.textContent).toContain('Courses that have their own Everyone certificate use that one instead.');
    });

    it('previews the Everyone choice of this window when a learner type goes back to default', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        await choose(0, 'gold');
        await choose(1, 'default');
        expect(selects()[1].options[1].textContent).toBe('Same as Everyone: Gold');
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toBe('<p>Gold Sample Course</p>');
        expect(document.body.textContent).not.toContain('use that one instead');
    });

    it('previews the chosen design with a sample course, inside a frame that cannot run scripts', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        await choose(3, 'gold');
        const frame = document.querySelector('iframe');
        expect(frame.getAttribute('srcdoc')).toBe('<p>Gold Sample Course</p>');
        expect(frame.getAttribute('sandbox')).toBe('');
    });

    it('sends only the changed rows for every selected course, then clears the selection and closes', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        await choose(2, 'blue');
        await choose(0, 'default');
        await act(async () => button('Save for 2 course(s)').click());
        const [url, options] = fetch.mock.calls[1];
        expect(url).toBe('/api/courses/bulk-certificate');
        expect(JSON.parse(options.body)).toEqual({
            courseIds: ['c1', 'c2'],
            rules: [{ group: 'everyone', templateId: null }, { group: 'college_learner', templateId: 'blue' }],
        });
        expect(onSaved).toHaveBeenCalled();
        expect(onOpenChange).toHaveBeenCalledWith(false);
    });

    it('stays open with the choices and selection kept when saving fails', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => (options.method ? reply({ error: 'Try later' }, false) : reply({ data }))));
        await show();
        await choose(1, 'gold');
        await act(async () => button('Save for 2 course(s)').click());
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Try later', variant: 'destructive' }));
        expect(onSaved).not.toHaveBeenCalled();
        expect(onOpenChange).not.toHaveBeenCalled();
        expect(selects()[1].value).toBe('gold');
    });

    it('shows the error and loads again when Retry is clicked', async () => {
        vi.stubGlobal('fetch', vi.fn()
            .mockImplementationOnce(() => reply({ error: 'Something went wrong' }, false))
            .mockImplementation(() => reply({ data })));
        await show();
        expect(document.querySelector('[role="alert"]').textContent).toBe('Something went wrong');
        await act(async () => button('Retry').click());
        expect(document.querySelector('[role="alert"]')).toBeNull();
        expect(selects()).toHaveLength(4);
    });
});
