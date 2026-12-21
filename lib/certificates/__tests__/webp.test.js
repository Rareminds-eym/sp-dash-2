// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toWebp } from '../webp';

// jsdom cannot decode or draw images, so the picture's size and the canvas result are set by each test.
let size;
let drawn;
beforeEach(() => {
    size = { width: 400, height: 300 };
    drawn = new Blob(['webp'], { type: 'image/webp' });
    vi.stubGlobal('Image', class {
        decode() { this.naturalWidth = size.width; this.naturalHeight = size.height; return Promise.resolve(); }
    });
    URL.createObjectURL = () => 'blob:picture';
    URL.revokeObjectURL = () => {};
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {} });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((resolve) => resolve(drawn));
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

const file = (name, type, bytes = 10) => {
    const result = new File(['x'], name, { type });
    Object.defineProperty(result, 'size', { value: bytes });
    return result;
};

describe('image conversion to WebP', () => {
    it('converts a picture and keeps a WebP file as it is', async () => {
        expect(await toWebp(file('logo.png', 'image/png'))).toBe(drawn);
        const webp = file('seal.webp', 'image/webp');
        expect(await toWebp(webp)).toBe(webp);
    });

    it('refuses a file over 20 MB before reading it', async () => {
        await expect(toWebp(file('huge.png', 'image/png', 21 * 1024 * 1024))).rejects.toThrow('"huge.png" is larger than 20 MB');
        await expect(toWebp(file('huge.webp', 'image/webp', 21 * 1024 * 1024))).rejects.toThrow('larger than 20 MB');
    });

    it('refuses a picture over 8000 pixels on a side before drawing it', async () => {
        size = { width: 9000, height: 300 };
        await expect(toWebp(file('wide.png', 'image/png'))).rejects.toThrow('"wide.png" is larger than 8000 pixels on a side');
        expect(HTMLCanvasElement.prototype.toBlob).not.toHaveBeenCalled();
    });

    it('checks the size of a WebP file too', async () => {
        size = { width: 9000, height: 300 };
        await expect(toWebp(file('wide.webp', 'image/webp'))).rejects.toThrow('"wide.webp" is larger than 8000 pixels on a side');
    });

    it('refuses an image over the 2 MB the server keeps, when it is added', async () => {
        await expect(toWebp(file('big.webp', 'image/webp', 3 * 1024 * 1024))).rejects.toThrow('"big.webp" is larger than 2 MB as WebP');
        drawn = new Blob(['webp'], { type: 'image/webp' });
        Object.defineProperty(drawn, 'size', { value: 3 * 1024 * 1024 });
        await expect(toWebp(file('photo.png', 'image/png', 5 * 1024 * 1024))).rejects.toThrow('"photo.png" is larger than 2 MB as WebP');
    });

    it('says the picture is too large, not that the browser is wrong, when nothing could be drawn', async () => {
        drawn = null;
        await expect(toWebp(file('big.png', 'image/png'))).rejects.toThrow('"big.png" is too large to convert');
    });

    it('asks for another browser only when the browser gave a PNG instead of WebP', async () => {
        drawn = new Blob(['png'], { type: 'image/png' });
        await expect(toWebp(file('logo.png', 'image/png'))).rejects.toThrow('This browser cannot convert images to WebP');
    });
});
