import { beforeEach, describe, expect, it, vi } from 'vitest';
const f = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('@/lib/services/course-assets-r2', () => ({ getSharedAssetsBucket: async () => ({ get: f.get }) }));
import { GET } from '@/app/api/storage/certificate-design-image/route';

const ID = '7f3a9c1e-2b4d-4c6e-8f00-123456789abc';
const load = (query: string) => GET(new Request(`http://localhost/api/storage/certificate-design-image${query}`));

beforeEach(() => f.get.mockReset());

describe('certificate design image for the preview', () => {
    it('serves the webp image from the certificate-designs folder', async () => {
        f.get.mockResolvedValue({ body: new Blob(['IMG']).stream(), httpMetadata: { contentType: 'image/webp' } });
        const response = await load(`?id=${ID}`);
        expect(f.get).toHaveBeenCalledWith(`certificate-designs/${ID}.webp`);
        expect(response.headers.get('Content-Type')).toBe('image/webp');
        expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
        expect(await response.text()).toBe('IMG');
    });

    it.each(['', '?id=../secret', `?id=${ID}.webp`, '?key=courses/resources/a.pdf'])('refuses %s without reading the bucket', async (query) => {
        expect((await load(query)).status).toBe(400);
        expect(f.get).not.toHaveBeenCalled();
    });

    it('answers 404 for a missing image or a file that is not webp', async () => {
        f.get.mockResolvedValueOnce(null).mockResolvedValueOnce({ body: new Blob(['<svg>']).stream(), httpMetadata: { contentType: 'image/svg+xml' } });
        expect((await load(`?id=${ID}`)).status).toBe(404);
        expect((await load(`?id=${ID}`)).status).toBe(404);
    });
});
