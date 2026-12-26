import { logAudit } from '@/lib/services/auditService';
import { authenticateSSORequest } from '@/lib/middleware/sso-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { getUserContext } from '@/lib/supabase-rls';
import { NextResponse } from 'next/server';
import { v4 as uuidv4 } from 'uuid';



export async function POST(request) {
  try {
    const { user, error: authError } = await authenticateSSORequest(request, ['super_admin', 'admin']);
    if (authError) return authError;
    const userContext = await getUserContext(user);
    
    if (!userContext) {
      return NextResponse.json({ error: 'User context not found' }, { status: 403 });
    }
    
    const body = await request.json();
    const { passportId, userId, note } = body;

    // Update passport status using RLS client
    const { error: updateError } = await supabaseAdmin
      .from('skill_passports')
      .update({ status: 'verified' })
      .eq('id', passportId);

    if (updateError) throw updateError;

    // Log verification using RLS client
    const { error: verifyError } = await supabaseAdmin
      .from('verifications')
      .insert({
        id: uuidv4(),
        targetTable: 'skill_passports',
        targetId: passportId,
        action: 'verify',
        performedBy: userId || userContext.id,
        note: note || 'Passport verified'
      });

    if (verifyError) throw verifyError;

    // Log audit
    await logAudit(userContext.id, 'verify_passport', passportId, { note });

    return NextResponse.json({ success: true, message: 'Passport verified successfully' });
  } catch (error) {
    console.error('API Error:', error);
    return NextResponse.json(
      { error: 'Internal server error', details: error.message },
      { status: 500 }
    );
  }
}
