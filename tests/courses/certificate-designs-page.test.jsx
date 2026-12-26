// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));
vi.mock('next/link', () => ({ default: ({ href, children }) => <a href={href}>{children}</a> }));
// page-loader.js holds JSX in a .js file, which only Next.js compiles; a stand-in shows its message.
vi.mock('@/components/ui/page-loader', () => ({ PageLoader: ({ message }) => <p role="status">{message}</p> }));
// jsdom cannot draw images, so the WebP conversion is replaced by a ready-made result.
vi.mock('@/lib/certificates/webp', () => ({
    toWebp: async (file) => {
        if (file.name.startsWith('too-big')) throw new Error(`"${file.name}" is larger than 20 MB. Please use a smaller image.`);
        return new Blob([`webp:${file.name}`], { type: 'image/webp' });
    },
    toDataUrl: async () => 'data:image/webp;base64,AAAA',
}));
import CertificateDesignsPage from '@/components/pages/CertificateDesignsPage';
import { UploadCertificateDialog } from '@/components/pages/course-management/UploadCertificateDialog';

const design = (id, name, status, usedBy = 0) => ({ id, name, status, usedBy, width: 100, height: 70, labels: {}, html_template: `<div class="background">${name}</div>` });
const templates = [design('d1', 'Gold Seal', 'draft'), design('d2', 'Blue', 'published', 3)];
const reply = (body, ok = true, status = ok ? 200 : 500) => Promise.resolve({ ok, status, json: async () => body });

// Browsers have Blob.text(); jsdom does not.
Blob.prototype.text ??= function text() {
    return new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(this); });
};

let root;
const render = (element) => act(async () => root.render(element));
const button = (text) => [...document.querySelectorAll('button')].find((item) => item.textContent.trim() === text);
const click = (element) => act(async () => element.click());
const card = (name) => [...document.querySelectorAll('li')].find((item) => item.textContent.includes(name));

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

describe('certificate designs page', () => {
    const actions = (name) => [...card(name).querySelectorAll('button')].map((item) => item.textContent.trim()).filter(Boolean);

    it('lists the designs with their status and where they are used, with no Retire button', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { templates } })));
        await render(<CertificateDesignsPage />);
        expect(card('Gold Seal').textContent).toContain('Draft');
        expect(card('Gold Seal').textContent).toContain('Not used by any course or default');
        expect(card('Blue').textContent).toContain('Published');
        expect(actions('Gold Seal')).toEqual(['Preview', 'Publish', 'Delete']);
        expect(actions('Blue')).toEqual(['Used by 3 certificate settings', 'Preview', 'Delete']);
    });

    it('publishes a draft', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => reply(options?.method ? { success: true } : { data: { templates } })));
        await render(<CertificateDesignsPage />);
        await click(button('Publish'));
        const [url, options] = fetch.mock.calls[1];
        expect(url).toBe('/api/certificates/templates/d1');
        expect(JSON.parse(options.body)).toEqual({ status: 'published' });
        expect(card('Gold Seal').textContent).toContain('Published');
    });

    it('shows which courses and defaults use a design', async () => {
        const usage = [{ courseId: null, courseName: null, group: 'teacher' }, { courseId: 'c1', courseName: 'Python', group: 'college_learner' }];
        vi.stubGlobal('fetch', vi.fn((url) => reply({ data: url.endsWith('/d2') ? { usage } : { templates } })));
        await render(<CertificateDesignsPage />);
        await click(button('Used by 3 certificate settings'));
        const rows = [...document.querySelectorAll('[role="dialog"] li')].map((row) => row.textContent);
        expect(rows).toEqual(['Default certificateTeacher', 'PythonCollege learner']);
    });

    it('deletes an unused design after confirming', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => reply(options?.method ? { success: true } : { data: { templates } })));
        await render(<CertificateDesignsPage />);
        await click(document.querySelector('[aria-label="Delete Gold Seal"]'));
        expect(fetch).toHaveBeenCalledTimes(1); // nothing happens before confirming
        expect(document.querySelector('[role="alertdialog"]').textContent).toContain('Delete "Gold Seal"?');
        await click([...document.querySelectorAll('[role="alertdialog"] button')].find((item) => item.textContent.trim() === 'Delete'));
        expect(fetch.mock.calls[1]).toEqual(['/api/certificates/templates/d1', { method: 'DELETE' }]);
        expect(card('Gold Seal')).toBeUndefined();
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: '"Gold Seal" was deleted.' }));
    });

    it('lists the courses that still use a design when deleting it is refused', async () => {
        const usage = [{ courseId: 'c1', courseName: 'Python', group: 'teacher' }];
        vi.stubGlobal('fetch', vi.fn((_url, options) => (options?.method === 'DELETE'
            ? reply({ error: 'This design is still used.', usage }, false)
            : reply({ data: _url.endsWith('/d2') ? { usage } : { templates } }))));
        await render(<CertificateDesignsPage />);
        await click(document.querySelector('[aria-label="Delete Blue"]'));
        await click([...document.querySelectorAll('[role="alertdialog"] button')].find((item) => item.textContent.trim() === 'Delete'));
        const dialog = document.querySelector('[role="dialog"]');
        expect(dialog.textContent).toContain('"Blue" is still used');
        expect([...dialog.querySelectorAll('li')].map((row) => row.textContent)).toEqual(['PythonTeacher']);
        expect(card('Blue')).toBeDefined();
    });

    it('renames a design', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => reply(options?.method ? { success: true } : { data: { templates } })));
        await render(<CertificateDesignsPage />);
        await click(document.querySelector('[aria-label="Rename Blue"]'));
        await act(async () => {
            const input = document.getElementById('rename-design');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Blue 2027');
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
        await click(button('Save'));
        const [url, options] = fetch.mock.calls[1];
        expect(url).toBe('/api/certificates/templates/d2');
        expect(options.method).toBe('PATCH');
        expect(JSON.parse(options.body)).toEqual({ name: 'Blue 2027' });
        expect(card('Blue 2027')).toBeDefined();
    });

    it('previews a design in a frame that cannot run scripts', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { templates } })));
        await render(<CertificateDesignsPage />);
        await click(document.querySelector('[aria-label="Preview Blue"]'));
        const frame = document.querySelector('iframe');
        expect(frame.getAttribute('srcdoc')).toBe('<div class="background">Blue</div>');
        expect(frame.getAttribute('sandbox')).toBe('');
        // As wide as the screen height allows, so a tall certificate is shown whole.
        expect(frame.parentElement.parentElement.style.maxWidth).toMatch(/95vh - 9rem/);
    });

    it('shows an empty state, and an error with Retry', async () => {
        vi.stubGlobal('fetch', vi.fn()
            .mockImplementationOnce(() => reply({ error: 'Something went wrong' }, false))
            .mockImplementation(() => reply({ data: { templates: [] } })));
        await render(<CertificateDesignsPage />);
        expect(document.querySelector('[role="alert"]').textContent).toBe('Something went wrong');
        await click(button('Retry'));
        expect(document.body.textContent).toContain('No certificate designs yet.');
    });

    it('stays up when a publish finishes while the list is reloading after an upload', async () => {
        let finishPublish;
        let finishReload;
        let lists = 0;
        vi.stubGlobal('fetch', vi.fn((url, options) => {
            if (options?.method === 'PATCH') return new Promise((resolve) => { finishPublish = () => resolve({ ok: true, json: async () => ({ success: true }) }); });
            if (options?.method === 'POST') return reply({ success: true, data: { id: 'd3' } });
            lists += 1;
            if (lists === 1) return reply({ data: { templates } });
            return new Promise((resolve) => { finishReload = () => resolve({ ok: true, json: async () => ({ data: { templates } }) }); });
        }));
        await render(<CertificateDesignsPage />);
        await click(button('Publish')); // still waiting for the server
        await click(button('Upload Design'));
        const name = document.getElementById('design-name');
        await act(async () => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(name, 'New');
            name.dispatchEvent(new Event('input', { bubbles: true }));
        });
        const input = document.getElementById('design-html');
        await act(async () => {
            Object.defineProperty(input, 'files', { value: [new File(['<div class="background">x</div>'], 'd.html')], configurable: true });
            input.dispatchEvent(new Event('change', { bubbles: true }));
            await new Promise((resolve) => { setTimeout(resolve, 20); });
        });
        await click(button('Upload as draft')); // the list now reloads
        await act(async () => finishPublish());
        await act(async () => finishReload());
        expect(card('Gold Seal')).toBeTruthy();
    });
});

describe('upload certificate design', () => {
    let onUploaded;
    const open = () => {
        onUploaded = vi.fn();
        return render(<UploadCertificateDialog open onOpenChange={() => {}} onUploaded={onUploaded} />);
    };
    const pick = (id, files) => act(async () => {
        const input = document.getElementById(id);
        Object.defineProperty(input, 'files', { value: files, configurable: true });
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((resolve) => { setTimeout(resolve, 20); }); // reading a file finishes after a timer in jsdom
    });
    const type = (id, value) => act(async () => {
        const input = document.getElementById(id);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const html = (text) => new File([text], 'design.html', { type: 'text/html' });
    const problems = () => [...document.querySelectorAll('[role="alert"] li')].map((item) => item.textContent);

    it('lists what is wrong with the design and does not allow the upload', async () => {
        await open();
        await type('design-name', 'Gold Seal');
        await pick('design-html', [html('<div class="background"><script>x</script>{{student}}</div>')]);
        expect(problems()).toEqual([
            'The <script> tag is not allowed.',
            expect.stringContaining('{{student}} is not a known placeholder'),
        ]);
        expect(button('Upload as draft').disabled).toBe(true);
    });

    it('asks for each image the design uses, previews it, and uploads the design with its images', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ success: true, data: { id: 'd1' } })));
        await open();
        await type('design-name', 'Gold Seal');
        await pick('design-html', [html('<div class="background"><img src="logo.png">{{learner_name}}</div>')]);
        expect(problems()).toEqual(['The image "logo.png" was not uploaded. Add a file with this name.']);

        await pick('design-images', [new File(['png'], 'logo.png', { type: 'image/png' }), new File(['png'], 'extra.png', { type: 'image/png' })]);
        expect(problems()).toEqual([]);
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toBe('<div class="background"><img src="data:image/webp;base64,AAAA">Sample Learner</div>');
        expect(document.body.textContent).toContain('extra.png (not used)');

        await click(button('Upload as draft'));
        const [url, options] = fetch.mock.calls[0];
        expect(url).toBe('/api/certificates/templates');
        expect(Object.fromEntries([...options.body.entries()].filter(([key]) => key !== 'images'))).toEqual({
            name: 'Gold Seal', width: '1123', height: '794', html: '<div class="background"><img src="logo.png">{{learner_name}}</div>',
        });
        const images = options.body.getAll('images');
        expect(images.map((image) => image.name)).toEqual(['logo.png']); // the unused image is left out
        expect(await images[0].text()).toBe('webp:logo.png');
        expect(onUploaded).toHaveBeenCalled();
    });

    it('adds the images that work and names only the one that failed', async () => {
        await open();
        await pick('design-html', [html('<div class="background"><img src="logo.png">{{learner_name}}</div>')]);
        await pick('design-images', [new File(['png'], 'logo.png', { type: 'image/png' }), new File(['png'], 'too-big.png', { type: 'image/png' })]);
        expect(problems()).toEqual([]); // logo.png was added even though too-big.png failed
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: '"too-big.png" is larger than 20 MB. Please use a smaller image.' }));
        expect(document.body.textContent).not.toContain('too-big.png (not used)');
    });

    it('keeps the HTML file chosen last when an earlier one finishes reading later', async () => {
        await open();
        const slow = html('<div class="background">old design</div>');
        slow.text = () => new Promise((resolve) => { setTimeout(() => resolve('<div class="background">old design</div>'), 60); });
        await pick('design-html', [slow]);
        await pick('design-html', [html('<div class="background">new design</div>')]);
        await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 80); }); });
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toContain('new design');
    });

    it('says so when the HTML file cannot be read', async () => {
        await open();
        const broken = html('x');
        broken.text = () => Promise.reject(new Error('read failed'));
        await pick('design-html', [broken]);
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: '"design.html" could not be read. Please choose it again.' }));
        expect(document.querySelector('iframe')).toBeNull();
    });

    it('stays open with the admin\'s work when the upload fails for a reason the server did not give', async () => {
        await open();
        await type('design-name', 'Gold Seal');
        await pick('design-html', [html('<div class="background">x</div>')]);
        vi.spyOn(FormData.prototype, 'append').mockImplementation(() => { throw new Error('Could not prepare the upload.'); });
        await click(button('Upload as draft'));
        vi.restoreAllMocks();
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Could not prepare the upload.' }));
        expect(document.getElementById('design-name').value).toBe('Gold Seal');
        expect(onUploaded).not.toHaveBeenCalled();
    });

    it("shows the server's problems when the upload is refused", async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'This design cannot be used yet.', problems: ['Server found a problem.'] }, false)));
        await open();
        await type('design-name', 'Gold Seal');
        await pick('design-html', [html('<div class="background">x</div>')]);
        await click(button('Upload as draft'));
        expect(problems()).toEqual(['Server found a problem.']);
        expect(onUploaded).not.toHaveBeenCalled();
    });
});

describe('edit a draft design', () => {
    const DRAFT = {
        ...design('d1', 'Gold Seal', 'draft'), width: 1123, height: 794, updated_at: '2026-12-21T06:00:00+00:00',
        html_template: '<div class="background" style="width:1200px;height:800px">Saved</div>',
    };
    const type = (id, value) => act(async () => {
        const input = document.getElementById(id);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const pick = (id, files) => act(async () => {
        const input = document.getElementById(id);
        Object.defineProperty(input, 'files', { value: files, configurable: true });
        input.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise((resolve) => { setTimeout(resolve, 20); });
    });
    const problems = () => [...document.querySelectorAll('[role="alert"] li')].map((item) => item.textContent);
    const open = async (saved = DRAFT, answer = () => reply({ success: true })) => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => (options?.method ? answer() : reply({ data: { templates: [saved] } }))));
        await render(<CertificateDesignsPage />);
        await click(document.querySelector('[aria-label="Edit Gold Seal"]'));
    };

    it('shows the saved values, asks for the matching size, previews it and saves', async () => {
        await open();
        expect(['design-name', 'design-width', 'design-height'].map((id) => document.getElementById(id).value)).toEqual(['Gold Seal', '1123', '794']);
        expect(problems()).toEqual([expect.stringContaining('This design is 1200 × 800 px')]);
        expect(document.getElementById('design-images')).not.toBeNull();
        expect(button('Save').disabled).toBe(true);
        await type('design-width', '1200');
        expect(button('Save').disabled).toBe(true);
        await type('design-height', '800');
        expect(problems()).toEqual([]);
        expect(document.querySelector('iframe').style.width).toBe('1200px');
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toContain('Saved');

        await click(button('Save'));
        const [url, options] = fetch.mock.calls[1];
        expect([url, options.method]).toEqual(['/api/certificates/templates/d1', 'PUT']);
        expect(Object.fromEntries(options.body.entries())).toEqual({ name: 'Gold Seal', width: '1200', height: '800', updatedAt: DRAFT.updated_at });
        expect(fetch).toHaveBeenCalledTimes(3); // the list reloads
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("fills in the design's own size with one click", async () => {
        await open();
        await click(button('Use 1200 × 800'));
        expect(['design-width', 'design-height'].map((id) => document.getElementById(id).value)).toEqual(['1200', '800']);
        expect(problems()).toEqual([]);
        expect(button('Save').disabled).toBe(false);
    });

    it('explains the placeholders and copies the instructions, or says so when it cannot', async () => {
        const writeText = vi.fn().mockResolvedValueOnce().mockRejectedValueOnce(new Error('blocked'));
        vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }));
        await open();
        expect(document.querySelector('dl').textContent).toContain('{{issue_date}}The day the certificate is created.');
        await click(button('Copy instructions'));
        expect(writeText).toHaveBeenCalledWith(expect.stringContaining('{{completion_date}} - Only for webinars: the day the webinar was completed.'));
        expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Copied' }));
        await click(button('Copy instructions'));
        expect(toast).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Error' }));
    });

    it('replaces the HTML and its images', async () => {
        await open();
        const html = '<div class="background" style="width:1123px;height:794px"><img src="logo.png"></div>';
        await pick('design-html', [new File([html], 'design.html')]);
        expect(problems()).toEqual(['The image "logo.png" was not uploaded. Add a file with this name.']);
        await pick('design-images', [new File(['png'], 'logo.png', { type: 'image/png' })]);
        await click(button('Save'));
        const { body } = fetch.mock.calls[1][1];
        expect(body.get('html')).toBe(html);
        expect(body.getAll('images').map((image) => image.name)).toEqual(['logo.png']);
    });

    it('takes the images before the HTML file, and does not save images on their own', async () => {
        await open({ ...DRAFT, width: 1200, height: 800 });
        await pick('design-images', [new File(['png'], 'logo.png', { type: 'image/png' })]);
        expect(problems()).toEqual(['Choose the HTML file that uses these images too.']);
        await type('design-name', 'Gold 2027');
        expect(button('Save').disabled).toBe(true);
        await pick('design-html', [new File(['<div class="background" style="width:1200px;height:800px"><img src="logo.png"></div>'], 'design.html')]);
        expect(problems()).toEqual([]);
        await click(button('Save'));
        expect(fetch.mock.calls[1][1].body.getAll('images').map((image) => image.name)).toEqual(['logo.png']);
    });

    it('goes back to the saved design when images added on their own are removed', async () => {
        await open({ ...DRAFT, width: 1200, height: 800 });
        await pick('design-images', [new File(['png'], 'logo.png', { type: 'image/png' })]);
        await click(document.querySelector('[aria-label="Remove logo.png"]'));
        expect(problems()).toEqual([]);
        expect(document.querySelector('iframe').getAttribute('srcdoc')).toContain('Saved');
    });

    it('renames a draft whose size never matched, without touching the design', async () => {
        await open();
        await type('design-name', 'Gold 2027');
        await click(button('Save'));
        const [, options] = fetch.mock.calls[1];
        expect(options.method).toBe('PATCH');
        expect(JSON.parse(options.body)).toEqual({ name: 'Gold 2027' });
    });

    it('sends nothing on Cancel or when nothing changed', async () => {
        await open({ ...DRAFT, width: 1200, height: 800 });
        expect(button('Save').disabled).toBe(true);
        await type('design-width', '1300');
        await click(button('Cancel'));
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(document.querySelector('[role="dialog"]')).toBeNull();
    });

    it("keeps the admin's work when saving fails", async () => {
        await open(DRAFT, () => reply({ error: 'Something went wrong. Please try again.' }, false));
        await type('design-width', '1200');
        await type('design-height', '800');
        await click(button('Save'));
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'Something went wrong. Please try again.' }));
        expect(document.getElementById('design-width').value).toBe('1200');
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it('closes the form and reloads the list when someone else changed the design first', async () => {
        await open(DRAFT, () => reply({ error: 'This design was just changed by someone else. Please refresh.' }, false, 409));
        await type('design-width', '1200');
        await type('design-height', '800');
        await click(button('Save'));
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('the list has been refreshed') }));
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(fetch).toHaveBeenCalledTimes(3); // the list reloads with the new version
    });

    it('lets a published design change only its name, and says how to change the size', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { templates } })));
        await render(<CertificateDesignsPage />);
        await click(document.querySelector('[aria-label="Rename Blue"]'));
        expect(document.querySelector('[role="dialog"]').textContent).toContain('To change the size, upload a new design.');
        expect(document.getElementById('design-width')).toBeNull();
    });
});
