import { NextResponse } from 'next/server';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { GALLERY_ADMIN_ROLES } from '@/lib/services/galleryPublications';
import { supabaseAdmin } from '@/lib/supabase-admin';

const ALLOWED_STATUSES = new Set(['pending', 'approved', 'withdrawn', 'all']);
const ALLOWED_TYPES = new Set(['project', 'certificate', 'all']);

export async function GET(request) {
  try {
    const { error: authError } = await authenticateSSORequest(request, GALLERY_ADMIN_ROLES);
    if (authError) return authError;

    const url = new URL(request.url);
    const page = Math.max(1, parseInt(url.searchParams.get('page') || '1', 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit') || '20', 10) || 20));
    const statusParam = url.searchParams.get('status') || 'pending';
    const typeParam = url.searchParams.get('type') || 'all';
    const search = (url.searchParams.get('search') || '').trim().toLowerCase();
    const sortOrder = url.searchParams.get('sortOrder') === 'asc' ? 'asc' : 'desc';

    const status = ALLOWED_STATUSES.has(statusParam) ? statusParam : 'pending';
    const type = ALLOWED_TYPES.has(typeParam) ? typeParam : 'all';

    // Fetch overall gallery status counts in parallel
    const [pendingCountRes, approvedCountRes, withdrawnCountRes] = await Promise.all([
      supabaseAdmin
        .from('gallery_publications')
        .select('id', { count: 'exact', head: true })
        .eq('gallery_status', 'pending'),
      supabaseAdmin
        .from('gallery_publications')
        .select('id', { count: 'exact', head: true })
        .eq('gallery_status', 'approved'),
      supabaseAdmin
        .from('gallery_publications')
        .select('id', { count: 'exact', head: true })
        .eq('gallery_status', 'withdrawn'),
    ]);

    // Check for errors in count queries; fail closed if any query fails
    if (pendingCountRes.error || approvedCountRes.error || withdrawnCountRes.error) {
      console.error('[Gallery Stats] Count query failed:', {
        pendingError: pendingCountRes.error?.message,
        approvedError: approvedCountRes.error?.message,
        withdrawnError: withdrawnCountRes.error?.message,
      });
      return new Response(
        JSON.stringify({ success: false, error: 'Failed to fetch gallery statistics' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const stats = {
      totalPending: pendingCountRes.count ?? 0,
      totalApproved: approvedCountRes.count ?? 0,
      totalWithdrawn: withdrawnCountRes.count ?? 0,
    };

    let listQuery = supabaseAdmin
      .from('gallery_publications')
      .select(
        'id, content_type, project_id, certificate_id, user_id, gallery_cover_image, gallery_images, gallery_description, gallery_video_url, gallery_status, gallery_consent_at, gallery_approved_at, gallery_rejection_reason, enable_gallery, created_at',
        { count: 'exact' }
      )
      .order('created_at', { ascending: sortOrder === 'asc' });

    if (status !== 'all') {
      listQuery = listQuery.eq('gallery_status', status);
    }
    if (type !== 'all') {
      listQuery = listQuery.eq('content_type', type);
    }

    // Apply search filter on gallery_publications table fields BEFORE pagination
    if (search) {
      // Escape PostgREST filter delimiters and LIKE wildcards to prevent injection
      const escapedSearch = search
        .replace(/\\/g, '\\\\')  // Backslash first (used for escaping)
        .replace(/%/g, '\\%')    // LIKE wildcard
        .replace(/_/g, '\\_')    // LIKE wildcard
        .replace(/,/g, '\\,')    // PostgREST delimiter
        .replace(/\(/g, '\\(')   // PostgREST delimiter
        .replace(/\)/g, '\\)')   // PostgREST delimiter
        .replace(/"/g, '\\"')    // PostgREST delimiter
        .replace(/\./g, '\\.');  // PostgREST delimiter
      
      listQuery = listQuery.or(
        `gallery_description.ilike.%${escapedSearch}%,` +
        `gallery_rejection_reason.ilike.%${escapedSearch}%`
      );
    }

    // Now paginate after filters are applied
    const offset = (page - 1) * limit;
    listQuery = listQuery.range(offset, offset + limit - 1);

    const { data: rows, error: listError, count } = await listQuery;
    if (listError) {
      console.error('[Gallery Publications] Fetch error:', listError);
      return NextResponse.json(
        { success: false, error: 'Failed to fetch gallery publications' },
        { status: 500 }
      );
    }

    const pubRows = rows || [];
    if (pubRows.length === 0) {
      return NextResponse.json({
        success: true,
        items: [],
        stats,
        pagination: { page, limit, total: 0, totalPages: 0 },
      });
    }

    // Chunk UUIDs to avoid URL length limits and query failures
    const chunkSize = 100;
    const projectIds = [...new Set(pubRows.map((r) => r.project_id).filter(Boolean))];
    const certIds = [...new Set(pubRows.map((r) => r.certificate_id).filter(Boolean))];
    const userIds = [...new Set(pubRows.map((r) => r.user_id).filter(Boolean))];

    const fetchInChunks = async (table, field, ids, columns) => {
      if (ids.length === 0) return [];
      const results = [];
      for (let i = 0; i < ids.length; i += chunkSize) {
        const chunk = ids.slice(i, i + chunkSize);
        const { data, error } = await supabaseAdmin
          .from(table)
          .select(columns)
          .in(field, chunk);
        if (error) {
          console.error(`[Gallery Publications] Failed to fetch ${table}:`, error.message);
          throw new Error(`Failed to fetch gallery data from ${table}`);
        }
        results.push(...(data || []));
      }
      return results;
    };

    let projectsData, certsData, learnersData, usersData;
    try {
      [projectsData, certsData, learnersData, usersData] = await Promise.all([
        fetchInChunks('projects', 'id', projectIds, 'id, title, approval_authority, approved_at, approved_by, description, tech_stack'),
        fetchInChunks('certificates', 'id', certIds, 'id, title, approved_at, approved_by, issuer, document_url, link'),
        fetchInChunks('learners', 'user_id', userIds, 'user_id, name, email, school_id, college_id, university_college_id, universityId'),
        fetchInChunks('users', 'id', userIds, 'id, email'),
      ]);
    } catch (error) {
      console.error('[Gallery Publications] Join lookup error:', error.message);
      return NextResponse.json(
        { success: false, error: 'Failed to fetch gallery details' },
        { status: 500 }
      );
    }

    const projectMap = Object.fromEntries((projectsData || []).map((p) => [p.id, p]));
    const certMap = Object.fromEntries((certsData || []).map((c) => [c.id, c]));
    const learnerMap = Object.fromEntries((learnersData || []).map((l) => [l.user_id, l]));
    const userMap = Object.fromEntries((usersData || []).map((u) => [u.id, u]));

    const orgIds = [
      ...new Set(
        (learnersData || [])
          .map((l) => l.school_id || l.college_id || l.university_college_id || l.universityId)
          .filter(Boolean)
      ),
    ];

    const orgMap = {};
    if (orgIds.length > 0) {
      const { data: orgRows, error: orgError } = await supabaseAdmin
        .from('organizations')
        .select('id, name, organization_type')
        .in('id', orgIds);
      if (orgError) {
        console.error('[Gallery Publications] Organization lookup error:', orgError.message);
        return NextResponse.json(
          { success: false, error: 'Failed to fetch institution details' },
          { status: 500 }
        );
      }
      (orgRows || []).forEach((o) => {
        orgMap[o.id] = o;
      });
    }

    let items = pubRows.map((gp) => {
      const project = gp.project_id ? projectMap[gp.project_id] || null : null;
      const certificate = gp.certificate_id ? certMap[gp.certificate_id] || null : null;
      const learner = gp.user_id ? learnerMap[gp.user_id] || null : null;
      const user = gp.user_id ? userMap[gp.user_id] || null : null;

      const orgId =
        learner?.school_id ||
        learner?.college_id ||
        learner?.university_college_id ||
        learner?.universityId ||
        null;
      const org = orgId ? orgMap[orgId] || null : null;

      const approvalAuthority =
        project?.approval_authority ||
        (learner?.school_id
          ? 'school_admin'
          : orgId
            ? 'college_admin'
            : 'rareminds_admin');

      const approvedAt = project?.approved_at || certificate?.approved_at || null;
      const approvedBy = project?.approved_by || certificate?.approved_by || null;

      return {
        id: gp.id,
        contentType: gp.content_type,
        title: project?.title || certificate?.title || 'Untitled',
        galleryDescription: gp.gallery_description || null,
        galleryCoverImage: gp.gallery_cover_image || null,
        galleryImages: Array.isArray(gp.gallery_images) ? gp.gallery_images : [],
        galleryVideoUrl: gp.gallery_video_url || null,
        galleryStatus: gp.gallery_status,
        galleryConsentAt: gp.gallery_consent_at || null,
        galleryApprovedAt: gp.gallery_approved_at || null,
        galleryRejectionReason: gp.gallery_rejection_reason || null,
        createdAt: gp.created_at,
        learner: {
          id: gp.user_id,
          name: learner?.name || null,
          email: user?.email || learner?.email || null,
        },
        institution: org
          ? {
              id: org.id,
              name: org.name,
              type: org.organization_type || null,
            }
          : null,
        institutionVerification: approvedAt || approvedBy
          ? {
              approvalAuthority,
              approvedAt,
            }
          : null,
        contentDetails:
          gp.content_type === 'project'
            ? {
                description: project?.description || null,
                techStack: Array.isArray(project?.tech_stack) ? project.tech_stack : [],
              }
            : {
                issuer: certificate?.issuer || null,
                documentUrl: certificate?.document_url || certificate?.link || null,
              },
      };
    });

    let total = count || 0;
    // Search is now applied at database level before pagination,
    // so total and items are correctly filtered

    return NextResponse.json({
      success: true,
      items,
      stats,
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('[Gallery Publications] Unexpected error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}
