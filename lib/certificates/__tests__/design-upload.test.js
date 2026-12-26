import { describe, expect, it, vi } from 'vitest';
import { prepareDesign, readForm, removeDesignImages, saveDesignImages } from '../design-upload';

const webp = (name, size = 0) => new File([new TextEncoder().encode('RIFF0000WEBPVP8 '), new Uint8Array(size)], name);
const HTML = '<div class="background"><img src="logo.png">{{learner_name}}</div>';

describe('preparing a design', () => {
    it('links only the images the design uses, without storing anything', async () => {
        const { html, images } = await prepareDesign(HTML, [webp('logo.png'), webp('extra.png')]);
        expect(images.size).toBe(1);
        expect(html).toContain(`certificate-design-image?id=${[...images.keys()][0]}"`);
    });

    it('reports a broken rule as a problem', async () => {
        expect(await prepareDesign(HTML, [])).toEqual({ problems: ['The image "logo.png" was not uploaded. Add a file with this name.'] });
    });

    it("accepts the design's own wording placeholders", async () => {
        const html = '<div class="background">{{certificate_type}}</div>';
        expect((await prepareDesign(html, [])).problems).toHaveLength(1);
        expect((await prepareDesign(html, [], { course: { certificate_type: 'A' }, webinar: { certificate_type: 'B' } })).problems).toBeUndefined();
    });

    it.each([
        ['too many images', Array.from({ length: 21 }, (_, index) => webp(`${index}.png`)), 'at most 20 images'],
        ['a large image', [webp('logo.png', 2 * 1024 * 1024)], 'larger than 2 MB'],
        ['a bad file name', [webp('../logo.png')], 'its own file name'],
        ['text instead of a file', ['logo.png'], 'its own file name'],
        ['a file that is not WebP', [new File(['<svg onload=x>'], 'logo.png')], 'could not be read'],
    ])('refuses %s', async (_name, files, error) => {
        expect((await prepareDesign(HTML, files)).error).toContain(error);
    });
});

it('separates the images from the other form fields', () => {
    const form = new FormData();
    form.append('name', 'Gold');
    form.append('images', webp('logo.png'));
    expect(readForm(form)).toMatchObject({ fields: { name: 'Gold' }, files: [{ name: 'logo.png' }] });
});

describe('storing images', () => {
    it('remembers the images already stored when a later one fails', async () => {
        const put = vi.fn().mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('down'));
        const saved = [];
        await expect(saveDesignImages({ put }, new Map([['a', 1], ['b', 2]]), saved)).rejects.toThrow('down');
        expect(saved).toEqual(['a']);
    });

    it('never fails when an image cannot be removed or there is no storage', async () => {
        const remove = vi.fn().mockRejectedValue(new Error('down'));
        await removeDesignImages({ delete: remove }, ['a']);
        await removeDesignImages(undefined, ['a']);
        expect(remove).toHaveBeenCalledWith('certificate-designs/a.webp');
    });
});
