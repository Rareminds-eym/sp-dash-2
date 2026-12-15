// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('next/link', () => ({ default: ({ href, children }) => <a href={href}>{children}</a> }));
// page-loader.js holds JSX in a .js file, which only Next.js compiles; a stand-in shows its message.
vi.mock('@/components/ui/page-loader', () => ({ PageLoader: ({ message }) => <p role="status">{message}</p> }));
// Radix Select needs browser layout, so a native select stands in for it.
vi.mock('@/components/ui/select', () => ({
    Select: ({ value, onValueChange, children }) => <select value={value} onChange={(e) => onValueChange(e.target.value)}>{children}</select>,
    SelectTrigger: () => null,
    SelectValue: () => null,
    SelectContent: ({ children }) => children,
    SelectItem: ({ value, children }) => <option value={value}>{children}</option>,
}));
import CertificateDefaultsPage from '@/components/pages/CertificateDefaultsPage';

const design = (id, name, status = 'published') => ({ id, name, status, width: 100, height: 70, labels: {}, html_template: `<p>${name} {{course_name}}</p>` });
const data = {
    templates: [design('blue', 'Blue'), design('gold', 'Gold'), design('old', 'Old', 'retired')],
    defaultRules: { teacher: 'gold' },
};
const reply = (body, ok = true) => Promise.resolve({ ok, json: async () => body });

let root;
const show = () => act(async () => root.render(<CertificateDefaultsPage />));
const selects = () => [...document.querySelectorAll('select')]; // school, college, teacher, anyone else (backup)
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

describe('default certificates page', () => {
    it('shows one default per learner type and a backup row', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        expect(selects().map((select) => select.value)).toEqual(['none', 'none', 'gold', 'none']);
        expect(document.body.textContent).toContain('Anyone else');
        expect(document.body.textContent).toContain("Backup: used when a learner's type is missing or their type has no default.");
        expect(selects()[3].options[0].textContent).toBe('No backup certificate');
        expect(document.querySelector('[role="status"]')).toBeNull(); // the loader is gone once loaded
        expect([...selects()[0].options].map((option) => option.value)).toEqual(['none', 'blue', 'gold']); // no retired design
        expect(selects()[0].options[0].textContent).toBe('No default certificate');
        expect(document.body.textContent).toContain('No default certificate is set for this learner type');
        expect(document.querySelector('a[href="/course-management/certificates/designs"]').textContent).toContain('Certificate Designs');
        expect(button('Save').disabled).toBe(true);
    });

    it('shows learner types without a default using the backup, and previews it', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { ...data, defaultRules: { everyone: 'blue' } } })));
        await show();
        expect(selects()[3].value).toBe('blue');
        expect(selects()[0].options[0].textContent).toBe('Use backup: Blue');
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toBe('<p>Blue Sample Course</p>');
        expect(document.body.textContent).toContain('Backup: Blue, shown with sample details.');
    });

    it('can remove the backup', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { ...data, defaultRules: { everyone: 'blue' } } })));
        await show();
        await choose(3, 'none');
        expect(selects()[0].options[0].textContent).toBe('No default certificate');
        expect(document.body.textContent).toContain('No backup certificate is set');
        await act(async () => button('Save').click());
        expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({ rules: [{ group: 'everyone', templateId: null }] });
    });

    it('previews the chosen design with a sample course, inside a frame that cannot run scripts', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        await choose(1, 'gold');
        const frame = document.querySelector('iframe');
        expect(frame.getAttribute('srcdoc')).toBe('<p>Gold Sample Course</p>');
        expect(frame.getAttribute('sandbox')).toBe('');
    });

    it('sends only the changed rows and keeps them as the new saved state', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data })));
        await show();
        await choose(2, 'none');
        await choose(0, 'gold');
        await act(async () => button('Save').click());
        const [url, options] = fetch.mock.calls[1];
        expect(url).toBe('/api/certificates/defaults');
        expect(JSON.parse(options.body)).toEqual({
            rules: [{ group: 'school_learner', templateId: 'gold' }, { group: 'teacher', templateId: null }],
        });
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Default certificates updated.' }));
        expect(button('Save').disabled).toBe(true);
    });

    it('keeps the choices when saving fails', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => (options.method ? reply({ error: 'Try later' }, false) : reply({ data }))));
        await show();
        await choose(1, 'gold');
        await act(async () => button('Save').click());
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Try later', variant: 'destructive' }));
        expect(selects()[1].value).toBe('gold');
        expect(button('Save').disabled).toBe(false);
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
