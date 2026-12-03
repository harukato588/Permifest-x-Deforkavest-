'use server';

import { revalidatePath } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission, requireRole } from '@/lib/auth/session';
import {
  AssignJudgeSchema,
  RemoveAssignmentSchema,
  SubmitJudgeScoresSchema,
  ToggleStageLockSchema,
  ToggleStagePublishSchema,
  type AssignJudgeInput,
  type RemoveAssignmentInput,
  type SubmitJudgeScoresInput,
  type ToggleStageLockInput,
  type ToggleStagePublishInput,
} from './schema';

export interface JudgingActionResult<T = void> {
  success: boolean;
  data?: T;
  error?: string;
}

export async function assignJudgeAction(
  raw: AssignJudgeInput
): Promise<JudgingActionResult<{ assignment_id: string }>> {
  try {
    const actor = await requirePermission('assignments.manage');
    const parsed = AssignJudgeSchema.safeParse(raw);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message || 'Data penugasan tidak valid.' };
    }

    const { submission_id, judge_id } = parsed.data;
    const admin = createAdminClient();

    // 1. Cek submission, stage lock status, dan informasi kompetisi + peserta
    const { data: submission, error: subErr } = await admin
      .from('submissions')
      .select(`
        id,
        stage:stages!submissions_stage_id_fkey ( id, scores_locked_at ),
        registration:registrations!submissions_registration_id_fkey (
          user_id,
          competition_id,
          user:users!registrations_user_id_fkey ( institution ),
          competition:competitions!registrations_competition_id_fkey ( scoring_config )
        )
      `)
      .eq('id', submission_id)
      .maybeSingle();

    if (subErr || !submission) {
      return { success: false, error: 'Karya peserta tidak ditemukan.' };
    }

    const stageObj = (Array.isArray(submission.stage) ? submission.stage[0] : submission.stage) as {
      id: string;
      scores_locked_at: string | null;
    } | null;
    if (stageObj?.scores_locked_at) {
      return { success: false, error: 'Penilaian tahap ini sudah dikunci sehingga penugasan tidak dapat diubah.' };
    }

    const regObj = (
      Array.isArray(submission.registration) ? submission.registration[0] : submission.registration
    ) as {
      user_id: string;
      competition_id: string;
      user: { institution: string | null } | Array<{ institution: string | null }> | null;
      competition: { scoring_config: Record<string, unknown> | null } | Array<{ scoring_config: Record<string, unknown> | null }> | null;
    } | null;

    if (!regObj) {
      return { success: false, error: 'Data pendaftaran karya tidak valid.' };
    }

    if (regObj.user_id === judge_id) {
      return { success: false, error: 'Juri tidak boleh menilai karya miliknya sendiri.' };
    }

    // 2. Pastikan target benar memiliki role 'juri' (global atau untuk kompetisi terkait)
    const { data: judgeRoleRows } = await admin
      .from('user_roles')
      .select('id, competition_id, roles!user_roles_role_id_fkey(key)')
      .eq('user_id', judge_id);

    const hasJudgeRole = (judgeRoleRows ?? []).some((row) => {
      const r = Array.isArray(row.roles) ? row.roles[0] : row.roles;
      const key = (r as { key?: string } | null)?.key;
      const scopeMatch = row.competition_id === null || row.competition_id === regObj.competition_id;
      return key === 'juri' && scopeMatch;
    });

    if (!hasJudgeRole) {
      return {
        success: false,
        error: 'Pengguna yang dipilih belum memiliki peran Juri untuk cabang lomba ini.',
      };
    }

    // 3. Cek benturan instansi jika scoring_config.block_same_institution === true
    const compObj = Array.isArray(regObj.competition) ? regObj.competition[0] : regObj.competition;
    const scoringConfig = compObj?.scoring_config ?? {};
    if (scoringConfig.block_same_institution === true) {
      const participantUser = Array.isArray(regObj.user) ? regObj.user[0] : regObj.user;
      const { data: judgeUser } = await admin
        .from('users')
        .select('institution')
        .eq('id', judge_id)
        .maybeSingle();

      const partInst = (participantUser?.institution || '').trim().toLowerCase();
      const judgeInst = (judgeUser?.institution || '').trim().toLowerCase();
      if (partInst && judgeInst && partInst === judgeInst) {
        return {
          success: false,
          error: 'Penugasan ditolak: juri berasal dari instansi yang sama dengan peserta (benturan kepentingan).',
        };
      }
    }

    // 4. Cek duplikasi penugasan
    const { data: existingAssign } = await admin
      .from('judge_assignments')
      .select('id')
      .eq('submission_id', submission_id)
      .eq('judge_id', judge_id)
      .maybeSingle();

    if (existingAssign) {
      return { success: false, error: 'Juri tersebut sudah ditugaskan pada karya ini.' };
    }

    // 5. Insert ke judge_assignments
    const { data: created, error: insertErr } = await admin
      .from('judge_assignments')
      .insert({
        submission_id,
        judge_id,
        assigned_by: actor.id,
        status: 'assigned',
      })
      .select('id')
      .single();

    if (insertErr || !created) {
      return { success: false, error: `Gagal menugaskan juri: ${insertErr?.message}` };
    }

    await admin.from('audit_logs').insert({
      actor_id: actor.id,
      actor_role: actor.role,
      action: 'assignment.create',
      entity_type: 'judge_assignments',
      entity_id: created.id,
      competition_id: regObj.competition_id,
      payload: { submission_id, judge_id },
    });

    revalidatePath('/dashboard/admin/penilaian');
    revalidatePath('/dashboard/juri');
    revalidatePath('/dashboard/juri/penugasan');

    return { success: true, data: { assignment_id: created.id } };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Gagal menugaskan juri.',
    };
  }
}

export async function removeJudgeAssignmentAction(
  raw: RemoveAssignmentInput
): Promise<JudgingActionResult> {
  try {
    const actor = await requirePermission('assignments.manage');
    const parsed = RemoveAssignmentSchema.safeParse(raw);
    if (!parsed.success) {
      return { success: false, error: 'ID penugasan tidak valid.' };
    }

    const admin = createAdminClient();
    const { data: assign, error: fetchErr } = await admin
      .from('judge_assignments')
      .select(`
        id,
        judge_id,
        submission_id,
        submission:submissions!judge_assignments_submission_id_fkey (
          stage:stages!submissions_stage_id_fkey ( scores_locked_at ),
          registration:registrations!submissions_registration_id_fkey ( competition_id )
        )
      `)
      .eq('id', parsed.data.assignment_id)
      .maybeSingle();

    if (fetchErr || !assign) {
      return { success: false, error: 'Penugasan juri tidak ditemukan.' };
    }

    const sub = Array.isArray(assign.submission) ? assign.submission[0] : assign.submission;
    const stageObj = sub && typeof sub === 'object'
      ? ((Array.isArray((sub as { stage?: unknown }).stage)
          ? (sub as { stage: unknown[] }).stage[0]
          : (sub as { stage?: unknown }).stage) as { scores_locked_at?: string | null } | undefined)
      : undefined;

    if (stageObj?.scores_locked_at) {
      return { success: false, error: 'Penilaian sudah dikunci. Cabut penugasan tidak diizinkan.' };
    }

    const { error: delErr } = await admin
      .from('judge_assignments')
      .delete()
      .eq('id', parsed.data.assignment_id);

    if (delErr) {
      return { success: false, error: `Gagal mencabut penugasan: ${delErr.message}` };
    }

    const regObj = sub && typeof sub === 'object'
      ? ((Array.isArray((sub as { registration?: unknown }).registration)
          ? (sub as { registration: unknown[] }).registration[0]
          : (sub as { registration?: unknown }).registration) as { competition_id?: string } | undefined)
      : undefined;

    await admin.from('audit_logs').insert({
      actor_id: actor.id,
      actor_role: actor.role,
      action: 'assignment.delete',
      entity_type: 'judge_assignments',
      entity_id: assign.id,
      competition_id: regObj?.competition_id ?? null,
      payload: { submission_id: assign.submission_id, judge_id: assign.judge_id },
    });

    revalidatePath('/dashboard/admin/penilaian');
    revalidatePath('/dashboard/juri');
    revalidatePath('/dashboard/juri/penugasan');

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Gagal mencabut penugasan.',
    };
  }
}

export async function submitJudgeScoresAction(
  raw: SubmitJudgeScoresInput
): Promise<JudgingActionResult> {
  try {
    const user = await requireRole(['juri']);
    const parsed = SubmitJudgeScoresSchema.safeParse(raw);
    if (!parsed.success) {
      return { success: false, error: parsed.error.issues[0]?.message || 'Data nilai tidak valid.' };
    }

    const { assignment_id, status, general_comment, scores } = parsed.data;
    const admin = createAdminClient();

    const { data: assign, error: fetchErr } = await admin
      .from('judge_assignments')
      .select(`
        id,
        judge_id,
        submission_id,
        submission:submissions!judge_assignments_submission_id_fkey (
          stage:stages!submissions_stage_id_fkey ( id, scores_locked_at ),
          registration:registrations!submissions_registration_id_fkey ( competition_id )
        )
      `)
      .eq('id', assignment_id)
      .eq('judge_id', user.id)
      .maybeSingle();

    if (fetchErr || !assign) {
      return { success: false, error: 'Penugasan tidak ditemukan atau bukan milik akun juri ini.' };
    }

    const sub = Array.isArray(assign.submission) ? assign.submission[0] : assign.submission;
    const stageObj = sub && typeof sub === 'object'
      ? ((Array.isArray((sub as { stage?: unknown }).stage)
          ? (sub as { stage: unknown[] }).stage[0]
          : (sub as { stage?: unknown }).stage) as { id?: string; scores_locked_at?: string | null } | undefined)
      : undefined;

    if (stageObj?.scores_locked_at) {
      return { success: false, error: 'Penilaian telah dikunci oleh panitia dan tidak dapat diubah lagi.' };
    }

    const regObj = sub && typeof sub === 'object'
      ? ((Array.isArray((sub as { registration?: unknown }).registration)
          ? (sub as { registration: unknown[] }).registration[0]
          : (sub as { registration?: unknown }).registration) as { competition_id?: string } | undefined)
      : undefined;

    const competitionId = regObj?.competition_id;
    if (!competitionId) {
      return { success: false, error: 'Kompetisi untuk karya ini tidak ditemukan.' };
    }

    // Validasi setiap kriteria milik kompetisi ini & nilai tidak melebihi max_score
    const { data: criteriaRows } = await admin
      .from('rubric_criteria')
      .select('id, name, max_score')
      .eq('competition_id', competitionId);

    const critMap = new Map(
      (criteriaRows ?? []).map((c) => [String(c.id), { name: String(c.name), max: Number(c.max_score ?? 100) }])
    );

    for (const item of scores) {
      const crit = critMap.get(item.criterion_id);
      if (!crit) {
        return { success: false, error: 'Kriteria rubrik tidak valid untuk lomba ini.' };
      }
      if (item.score < 0 || item.score > crit.max) {
        return {
          success: false,
          error: `Nilai untuk "${crit.name}" harus antara 0 dan ${crit.max}.`,
        };
      }
    }

    if (status === 'submitted' && criteriaRows && scores.length < criteriaRows.length) {
      return {
        success: false,
        error: 'Semua kriteria rubrik wajib diisi sebelum mengirim penilaian final.',
      };
    }

    // Upsert semua skor ke tabel scores
    const upsertRows = scores.map((item) => ({
      assignment_id,
      criterion_id: item.criterion_id,
      score: item.score,
      comment: item.comment?.trim() || null,
    }));

    const { error: upsertErr } = await admin
      .from('scores')
      .upsert(upsertRows, { onConflict: 'assignment_id,criterion_id' });

    if (upsertErr) {
      return { success: false, error: `Gagal menyimpan skor: ${upsertErr.message}` };
    }

    const now = new Date().toISOString();
    const { error: updateAssignErr } = await admin
      .from('judge_assignments')
      .update({
        status,
        general_comment: general_comment?.trim() || null,
        submitted_at: status === 'submitted' ? now : null,
      })
      .eq('id', assignment_id);

    if (updateAssignErr) {
      return { success: false, error: `Gagal memperbarui status penugasan: ${updateAssignErr.message}` };
    }

    await admin.from('audit_logs').insert({
      actor_id: user.id,
      actor_role: 'juri',
      action: status === 'submitted' ? 'score.submit' : 'score.draft',
      entity_type: 'judge_assignments',
      entity_id: assignment_id,
      competition_id: competitionId,
      payload: { scores_count: scores.length, status },
    });

    revalidatePath('/dashboard/juri');
    revalidatePath('/dashboard/juri/penugasan');
    revalidatePath(`/dashboard/juri/penugasan/${assignment_id}`);
    revalidatePath('/dashboard/juri/riwayat');
    revalidatePath('/dashboard/admin/penilaian');

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Gagal menyimpan penilaian.',
    };
  }
}

export async function toggleStageLockAction(
  raw: ToggleStageLockInput
): Promise<JudgingActionResult> {
  try {
    const actor = await requirePermission('scores.lock');
    const parsed = ToggleStageLockSchema.safeParse(raw);
    if (!parsed.success) {
      return { success: false, error: 'Parameter penguncian tahap tidak valid.' };
    }

    const { stage_id, lock } = parsed.data;
    const admin = createAdminClient();

    const { data: stage, error: fetchErr } = await admin
      .from('stages')
      .select('id, name, competition_id')
      .eq('id', stage_id)
      .maybeSingle();

    if (fetchErr || !stage) {
      return { success: false, error: 'Tahapan kompetisi tidak ditemukan.' };
    }

    const now = new Date().toISOString();
    const { error: updateErr } = await admin
      .from('stages')
      .update({
        scores_locked_at: lock ? now : null,
        scores_locked_by: lock ? actor.id : null,
      })
      .eq('id', stage_id);

    if (updateErr) {
      return { success: false, error: `Gagal mengubah status kunci nilai: ${updateErr.message}` };
    }

    await admin.from('audit_logs').insert({
      actor_id: actor.id,
      actor_role: actor.role,
      action: lock ? 'stage.scores_lock' : 'stage.scores_unlock',
      entity_type: 'stages',
      entity_id: stage_id,
      competition_id: stage.competition_id,
      payload: { stage_name: stage.name, lock },
    });

    revalidatePath('/dashboard/admin/penilaian');
    revalidatePath('/dashboard/juri');
    revalidatePath('/dashboard/juri/penugasan');

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Gagal mengubah kunci nilai tahap.',
    };
  }
}

export async function toggleStagePublishAction(
  raw: ToggleStagePublishInput
): Promise<JudgingActionResult> {
  try {
    const actor = await requirePermission('results.write');
    const parsed = ToggleStagePublishSchema.safeParse(raw);
    if (!parsed.success) {
      return { success: false, error: 'Parameter rilis hasil tahap tidak valid.' };
    }

    const { stage_id, publish } = parsed.data;
    const admin = createAdminClient();

    const { data: stage, error: fetchErr } = await admin
      .from('stages')
      .select('id, name, competition_id, scores_locked_at')
      .eq('id', stage_id)
      .maybeSingle();

    if (fetchErr || !stage) {
      return { success: false, error: 'Tahapan kompetisi tidak ditemukan.' };
    }

    if (publish && !stage.scores_locked_at) {
      return {
        success: false,
        error: 'Kunci nilai tahap ini terlebih dahulu sebelum merilis hasil resmi.',
      };
    }

    const now = new Date().toISOString();
    const { error: updateErr } = await admin
      .from('stages')
      .update({
        results_published_at: publish ? now : null,
      })
      .eq('id', stage_id);

    if (updateErr) {
      return { success: false, error: `Gagal memperbarui status rilis hasil: ${updateErr.message}` };
    }

    await admin.from('audit_logs').insert({
      actor_id: actor.id,
      actor_role: actor.role,
      action: publish ? 'stage.results_publish' : 'stage.results_unpublish',
      entity_type: 'stages',
      entity_id: stage_id,
      competition_id: stage.competition_id,
      payload: { stage_name: stage.name, publish },
    });

    revalidatePath('/dashboard/admin/penilaian');
    revalidatePath('/dashboard/peserta/hasil');
    revalidatePath('/leaderboard');

    return { success: true };
  } catch (err: unknown) {
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Gagal memperbarui status rilis hasil.',
    };
  }
}
