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
    toWebp: async (file) => new Blob([`webp:${file.name}`], { type: 'image/webp' }),
    toDataUrl: async () => 'data:image/webp;base64,AAAA',
}));
import CertificateDesignsPage from '@/components/pages/CertificateDesignsPage';
import { UploadCertificateDialog } from '@/components/pages/course-management/UploadCertificateDialog';

const design = (id, name, status, usedBy = 0) => ({ id, name, status, usedBy, width: 100, height: 70, labels: {}, html_template: `<div class="background">${name}</div>` });
const templates = [design('d1', 'Gold Seal', 'draft'), design('d2', 'Blue', 'published', 3)];
const reply = (body, ok = true) => Promise.resolve({ ok, json: async () => body });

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
    it('lists the designs with their status and how many settings use them', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { templates } })));
        await render(<CertificateDesignsPage />);
        expect(card('Gold Seal').textContent).toContain('Draft');
        expect(card('Blue').textContent).toContain('Published');
        expect(card('Blue').textContent).toContain('Used by 3 certificate settings');
        expect(card('Gold Seal').querySelector('button:nth-of-type(2)').textContent.trim()).toBe('Publish');
        expect(card('Blue').querySelector('button:nth-of-type(2)').textContent.trim()).toBe('Retire');
    });

    it('publishes a draft', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => reply(options?.method ? { success: true } : { data: { templates } })));
        await render(<CertificateDesignsPage />);
        await click(card('Gold Seal').querySelector('button:nth-of-type(2)'));
        const [url, options] = fetch.mock.calls[1];
        expect(url).toBe('/api/certificates/templates/d1');
        expect(JSON.parse(options.body)).toEqual({ status: 'published' });
        expect(card('Gold Seal').textContent).toContain('Published');
    });

    it('keeps a design published when retiring it is refused', async () => {
        vi.stubGlobal('fetch', vi.fn((_url, options) => (options?.method ? reply({ error: 'This design is used by 3 certificate setting(s).' }, false) : reply({ data: { templates } }))));
        await render(<CertificateDesignsPage />);
        await click(card('Blue').querySelector('button:nth-of-type(2)'));
        expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: 'This design is used by 3 certificate setting(s).', variant: 'destructive' }));
        expect(card('Blue').textContent).toContain('Published');
    });

    it('previews a design in a frame that cannot run scripts', async () => {
        vi.stubGlobal('fetch', vi.fn(() => reply({ data: { templates } })));
        await render(<CertificateDesignsPage />);
        await click(document.querySelector('[aria-label="Preview Blue"]'));
        const frame = document.querySelector('iframe');
        expect(frame.getAttribute('srcdoc')).toBe('<div class="background">Blue</div>');
        expect(frame.getAttribute('sandbox')).toBe('');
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
