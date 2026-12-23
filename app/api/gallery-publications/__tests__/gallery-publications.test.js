import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockAuthenticateSSORequest = vi.fn();
const mockLogAudit = vi.fn();
const mockFrom = vi.fn();

vi.mock('@/lib/middleware/sso-auth', () => ({
  authenticateSSORequest: (...args) => mockAuthenticateSSORequest(...args),
}));

vi.mock('@/lib/services/auditService', () => ({
  logAudit: (...args) => mockLogAudit(...args),
}));

vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: (...args) => mockFrom(...args),
  },
}));

import { extractGalleryAssetKey } from '@/lib/services/galleryPublications';
import { GET as listHandler } from '@/app/api/gallery-publications/route';
import { POST as approveHandler } from '@/app/api/gallery-publications/approve/route';
import { POST as rejectHandler } from '@/app/api/gallery-publications/reject/route';

const VALID_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';
const ADMIN_ID = '33333333-3333-4333-8333-333333333333';

function createChain(result) {
  const chain = {
    select: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    in: vi.fn(() => chain),
    order: vi.fn(() => chain),
    range: vi.fn(() => Promise.resolve(result)),
    maybeSingle: vi.fn(() => Promise.resolve(result)),
    update: vi.fn(() => chain),
    insert: vi.fn(() => Promise.resolve({ error: null })),
    then: (resolve, reject) => Promise.resolve(result).then(resolve, reject),
  };
  return chain;
}

describe('gallery-publications API routes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthenticateSSORequest.mockResolvedValue({
      user: { id: ADMIN_ID, roles: ['super_admin'] },
      error: null,
    });
  });

  describe('extractGalleryAssetKey', () => {
    it('extracts valid gallery keys from R2 URLs and proxy URLs', () => {
      const key = `uploads/${USER_ID}/gallery/projects/12345-abc.png`;
      expect(extractGalleryAssetKey(`https://storage-sp.rareminds.in/${key}`)).toBe(key);
      expect(
        extractGalleryAssetKey(
          `http://localhost:8788/api/storage/document-access?key=${encodeURIComponent(key)}&mode=inline`
        )
      ).toBe(key);
    });

    it('rejects traversal and non-gallery keys', () => {
      expect(extractGalleryAssetKey(`uploads/${USER_ID}/resume.pdf`)).toBeNull();
      expect(extractGalleryAssetKey(`uploads/${USER_ID}/gallery/projects/../secret.png`)).toBeNull();
    });
  });

  describe('GET /api/gallery-publications', () => {
    it('returns 401 when unauthenticated', async () => {
      mockAuthenticateSSORequest.mockResolvedValueOnce({
        user: null,
        error: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
      });

      const res = await listHandler(new Request('http://localhost:3010/api/gallery-publications'));
      expect(res.status).toBe(401);
    });

    it('returns pending gallery items with joined project, learner, and organization data', async () => {
      const gpRow = {
        id: VALID_ID,
        content_type: 'project',
        project_id: '44444444-4444-4444-8444-444444444444',
        certificate_id: null,
        user_id: USER_ID,
        gallery_cover_image: `https://storage-sp.rareminds.in/uploads/${USER_ID}/gallery/projects/cover.png`,
        gallery_images: [],
        gallery_description: 'Public desc',
        gallery_video_url: null,
        gallery_status: 'pending',
        gallery_consent_at: '2026-12-16T00:00:00Z',
        gallery_approved_at: null,
        gallery_rejection_reason: null,
        enable_gallery: true,
        created_at: '2026-12-16T00:00:00Z',
      };

      let gpCountCall = 0;
      mockFrom.mockImplementation((table) => {
        if (table === 'gallery_publications') {
          gpCountCall += 1;
          if (gpCountCall === 1) return createChain({ count: 1 });
          if (gpCountCall === 2) return createChain({ count: 2 });
          if (gpCountCall === 3) return createChain({ count: 0 });
          return createChain({ data: [gpRow], count: 1, error: null });
        }
        if (table === 'projects') {
          return createChain({
            data: [
              {
                id: gpRow.project_id,
                title: 'AI Project',
                description: 'Desc',
                tech_stack: ['React'],
                approval_authority: 'school_admin',
                approved_by: ADMIN_ID,
                approved_at: '2026-12-15T00:00:00Z',
              },
            ],
          });
        }
        if (table === 'learners') {
          return createChain({
            data: [{ id: 'learner-1', user_id: USER_ID, name: 'Test Learner', email: 'l@test.com', school_id: 'org-1' }],
          });
        }
        if (table === 'users') {
          return createChain({ data: [{ id: USER_ID, email: 'l@test.com' }] });
        }
        if (table === 'organizations') {
          return createChain({ data: [{ id: 'org-1', name: 'Test School', organization_type: 'school' }] });
        }
        return createChain({ data: [] });
      });

      const res = await listHandler(new Request('http://localhost:3010/api/gallery-publications'));
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.stats).toEqual({ totalPending: 1, totalApproved: 2, totalWithdrawn: 0 });
      expect(json.items).toHaveLength(1);
      expect(json.items[0].title).toBe('AI Project');
      expect(json.items[0].institution).toEqual({ id: 'org-1', name: 'Test School', type: 'school' });
    });
  });

  describe('POST /api/gallery-publications/approve', () => {
    it('approves a pending item and writes verifications + audit log', async () => {
      let gpCall = 0;
      mockFrom.mockImplementation((table) => {
        if (table === 'gallery_publications') {
          gpCall += 1;
          if (gpCall === 1) return createChain({ data: { id: VALID_ID, gallery_status: 'pending' }, error: null });
          return createChain({
            data: { id: VALID_ID, gallery_status: 'approved', gallery_approved_at: '2026-12-16T01:00:00Z' },
            error: null,
          });
        }
        return createChain({ error: null });
      });

      const res = await approveHandler(
        new Request('http://localhost:3010/api/gallery-publications/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: VALID_ID }),
        })
      );
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.success).toBe(true);
      expect(json.galleryStatus).toBe('approved');
      expect(mockLogAudit).toHaveBeenCalledWith(ADMIN_ID, 'approve_gallery_publication', VALID_ID, {
        note: 'Approved for gallery publication',
      });
    });

    it('returns 400 when item is not pending', async () => {
      mockFrom.mockImplementation(() =>
        createChain({ data: { id: VALID_ID, gallery_status: 'approved' }, error: null })
      );

      const res = await approveHandler(
        new Request('http://localhost:3010/api/gallery-publications/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: VALID_ID }),
        })
      );
      expect(res.status).toBe(400);
    });

    it('returns 409 on concurrent modification', async () => {
      let gpCall = 0;
      mockFrom.mockImplementation(() => {
        gpCall += 1;
        if (gpCall === 1) return createChain({ data: { id: VALID_ID, gallery_status: 'pending' }, error: null });
        return createChain({ data: null, error: null });
      });

      const res = await approveHandler(
        new Request('http://localhost:3010/api/gallery-publications/approve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: VALID_ID }),
        })
      );
      expect(res.status).toBe(409);
    });
  });

  describe('POST /api/gallery-publications/reject', () => {
    it('rejects reason shorter than 10 characters with 400', async () => {
      const res = await rejectHandler(
        new Request('http://localhost:3010/api/gallery-publications/reject', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: VALID_ID, reason: 'too short' }),
        })
      );
      expect(res.status).toBe(400);
    });

    it('strips HTML and marks item withdrawn on valid rejection', async () => {
      let gpCall = 0;
      mockFrom.mockImplementation((table) => {
        if (table === 'gallery_publications') {
          gpCall += 1;
          if (gpCall === 1) return createChain({ data: { id: VALID_ID, gallery_status: 'pending' }, error: null });
          return createChain({
            data: { id: VALID_ID, gallery_status: 'withdrawn', gallery_rejection_reason: 'Low quality image' },
            error: null,
          });
        }
        return createChain({ error: null });
      });

      const res = await rejectHandler(
        new Request('http://localhost:3010/api/gallery-publications/reject', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: VALID_ID, reason: '<b>Low quality image</b>' }),
        })
      );
      const json = await res.json();

      expect(res.status).toBe(200);
      expect(json.galleryStatus).toBe('withdrawn');
      expect(mockLogAudit).toHaveBeenCalledWith(ADMIN_ID, 'reject_gallery_publication', VALID_ID, {
        note: 'Low quality image',
      });
    });
  });
});
