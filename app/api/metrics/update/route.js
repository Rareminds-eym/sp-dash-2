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

    // Count active universities from universities table (only where isactive=true)
    const { data: universities, error: universitiesError } = await supabaseAdmin
      .from('universities')
      .select('id')
      .eq('isactive', true);
    
    const activeUniversities = universities?.length || 0;
    
    if (universitiesError) {
      console.error('Error fetching universities:', universitiesError);
    }

    // Count active recruiters from recruiters table (only where isactive=true)
    const { data: recruiters } = await supabaseAdmin
      .from('recruiters')
      .select('id')
      .eq('isactive', true);
    
    const activeRecruiters = recruiters?.length || 0;

    // Count students
    const { data: students } = await supabaseAdmin
      .from('students')
      .select('id');
    
    const registeredStudents = students?.length || 0;

    // Get passports for verification metrics
    const { data: passports } = await supabaseAdmin
      .from('skill_passports')
      .select('status');
    
    const totalPassports = passports?.length || 0;
    const verifiedPassports = passports?.filter(p => p.status === 'verified').length || 0;
    
    // Calculate employability index
    const employabilityIndex = registeredStudents > 0 
      ? parseFloat(((verifiedPassports / registeredStudents) * 100).toFixed(1))
      : 0;

    // Count job secured (hired placements)
    const { data: hiredPlacements, error: placementError } = await supabaseAdmin
      .from('placements')
      .select('id')
      .eq('placementStatus', 'hired');
    
    if (placementError) throw placementError;
    
    const jobSecured = hiredPlacements?.length || 0;

    // Get today's date in YYYY-MM-DD format
    const today = new Date().toISOString().split('T')[0];

    // Check if a snapshot for today already exists
    const { data: existingSnapshot } = await supabaseAdmin
      .from('metrics_snapshots')
      .select('id')
      .eq('snapshotDate', today)
      .maybeSingle();

    let result;
    if (existingSnapshot) {
      // Update existing snapshot
      const { error: updateError } = await supabaseAdmin
        .from('metrics_snapshots')
        .update({
          activeUniversities,
          registeredStudents,
          verifiedPassports,
          employabilityIndex,
          activeRecruiters,
          jobsecured: jobSecured
        })
        .eq('id', existingSnapshot.id);

      if (updateError) throw updateError;
      result = { action: 'updated', snapshotDate: today };
    } else {
      // Insert new snapshot
      const { error: insertError } = await supabaseAdmin
        .from('metrics_snapshots')
        .insert({
          id: uuidv4(),
          snapshotDate: today,
          activeUniversities,
          registeredStudents,
          verifiedPassports,
          employabilityIndex,
          activeRecruiters,
          jobsecured: jobSecured
        });

      if (insertError) throw insertError;
      result = { action: 'created', snapshotDate: today };
    }

    return NextResponse.json({
      success: true,
      message: `Metrics snapshot ${result.action} successfully`,
      data: {
        snapshotDate: result.snapshotDate,
        activeUniversities,
        registeredStudents,
        verifiedPassports,
        employabilityIndex,
        activeRecruiters,
        jobSecured
      }
    });
  } catch (error) {
    console.error('Error updating metrics snapshot:', error);
    return NextResponse.json(
      { error: 'Failed to update metrics snapshot', details: error.message },
      { status: 500 }
    );
  }
}
