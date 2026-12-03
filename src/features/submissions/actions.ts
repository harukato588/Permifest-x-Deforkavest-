'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission, requireUser } from '@/lib/auth/session';
import { SubmitWorkSchema, type SubmitWorkInput } from './schema';
import { getAllSubmissionsForAdminQuery, type SubmissionRow } from './queries';

export interface ActionResult<T = void> {
  success: boolean;
  data?: T;
  error?: string;
}

/**
 * Server Action: Mengambil data submission untuk panel admin
 */
export async function getSubmissionsForAdminAction(filters?: {
  competitionId?: string;
  stageId?: string;
  onlyLatest?: boolean;
}): Promise<SubmissionRow[]> {
  return await getAllSubmissionsForAdminQuery(filters);
}

/**
 * Server Action: Mengumpulkan Karya Peserta (File atau Tautan Figma)
 * Memvalidasi batas waktu tahapan, status pembayaran, dan versi pengumpulan
 */
export async function submitWorkAction(raw: SubmitWorkInput): Promise<ActionResult<{ submission_id: string; version: number }>> {
  try {
    const user = await requireUser();
    const parsed = SubmitWorkSchema.safeParse(raw);

    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || 'Data pengumpulan karya tidak valid.',
      };
    }

    const {
      registration_id,
      stage_id,
      kind,
      storage_path,
      original_filename,
      mime,
      size_bytes,
      link_url,
      notes,
    } = parsed.data;

    const admin = createAdminClient();

    // 1. Verifikasi registrasi milik user (atau user sebagai kapten/anggota tim)
    const { data: reg, error: regErr } = await admin
      .from('registrations')
      .select('id, user_id, competition_id, status, team_id')
      .eq('id', registration_id)
      .maybeSingle();

    if (regErr || !reg) {
      return { success: false, error: 'Pendaftaran tidak ditemukan.' };
    }

    // Jika registrasi bukan dibuat oleh user langsung, cek apakah user anggota tim
    if (reg.user_id !== user.id) {
      if (!reg.team_id) {
        return { success: false, error: 'Anda tidak memiliki hak akses ke pendaftaran ini.' };
      }

      const { data: member } = await admin
        .from('team_members')
        .select('id')
        .eq('team_id', reg.team_id)
        .eq('user_id', user.id)
        .maybeSingle();

      if (!member) {
        return { success: false, error: 'Anda bukan anggota dari tim pendaftar ini.' };
      }
    }

    // 2. Verifikasi status pendaftaran (harus sudah verified / registered)
    if (reg.status !== 'registered') {
      return {
        success: false,
        error: 'Pendaftaran Anda belum terverifikasi atau pembayaran belum disetujui panitia.',
      };
    }

    // 3. Verifikasi tahapan lomba & batas waktu pengumpulan
    const { data: stage, error: stageErr } = await admin
      .from('stages')
      .select('id, name, competition_id, submission_deadline, ends_at, scores_locked_at')
      .eq('id', stage_id)
      .maybeSingle();

    if (stageErr || !stage) {
      return { success: false, error: 'Tahapan kompetisi tidak valid.' };
    }

    if (stage.competition_id !== reg.competition_id) {
      return { success: false, error: 'Tahapan tidak sesuai dengan cabang kompetisi yang didaftarkan.' };
    }

    if (stage.scores_locked_at) {
      return { success: false, error: 'Penilaian tahapan ini telah dikunci oleh panitia.' };
    }

    const now = new Date();
    const deadlineStr = stage.submission_deadline || stage.ends_at;
    if (deadlineStr && new Date(deadlineStr) < now) {
      return {
        success: false,
        error: `Batas waktu pengumpulan karya untuk tahapan "${stage.name}" telah berakhir.`,
      };
    }

    // 3b. Validasi integritas path berkas atau host tautan Figma
    if (storage_path) {
      const expectedPrefix = `${stage.competition_id}/${registration_id}/`;
      if (storage_path.includes('..') || !storage_path.startsWith(expectedPrefix)) {
        return {
          success: false,
          error: 'Path berkas karya tidak valid atau tidak sesuai dengan pendaftaran Anda.',
        };
      }
    }

    if (kind === 'link' && link_url) {
      const { data: compInfo } = await admin
        .from('competitions')
        .select('slug, submission_config')
        .eq('id', reg.competition_id)
        .maybeSingle();

      const linkType = (compInfo?.submission_config as { link_type?: string } | null)?.link_type;
      if (compInfo?.slug === 'uiux' || linkType === 'figma') {
        try {
          const parsedUrl = new URL(link_url);
          const host = parsedUrl.hostname.toLowerCase();
          if (host !== 'figma.com' && !host.endsWith('.figma.com')) {
            return {
              success: false,
              error: 'Tautan desain UI/UX wajib berasal dari domain figma.com.',
            };
          }
        } catch {
          return { success: false, error: 'Format tautan Figma tidak valid.' };
        }
      }
    }

    // 4. Hitung versi pengumpulan (version = last_version + 1)
    const { data: latestSub } = await admin
      .from('submissions')
      .select('id, version')
      .eq('registration_id', registration_id)
      .eq('stage_id', stage_id)
      .order('version', { ascending: false })
      .limit(1)
      .maybeSingle();

    const newVersion = latestSub ? latestSub.version + 1 : 1;

    // 5. Update versi sebelumnya agar is_latest = false
    if (latestSub) {
      await admin
        .from('submissions')
        .update({ is_latest: false })
        .eq('registration_id', registration_id)
        .eq('stage_id', stage_id);
    }

    // 6. Simpan baris submission baru
    const { data: newSub, error: insertErr } = await admin
      .from('submissions')
      .insert({
        registration_id,
        stage_id,
        version: newVersion,
        is_latest: true,
        kind,
        storage_path: storage_path || null,
        original_filename: original_filename || null,
        mime: mime || null,
        size_bytes: size_bytes ?? null,
        link_url: kind === 'link' ? link_url : null,
        additional_files: notes ? [{ type: 'notes', content: notes }] : [],
        submitted_at: now.toISOString(),
      })
      .select('id')
      .single();

    if (insertErr || !newSub) {
      return { success: false, error: `Gagal menyimpan submission: ${insertErr?.message}` };
    }

    // 7. Catat audit log
    await admin.from('audit_logs').insert({
      actor_id: user.id,
      actor_role: user.role,
      action: 'submission.create',
      entity_type: 'submissions',
      entity_id: newSub.id,
      competition_id: reg.competition_id,
      payload: {
        registration_id,
        stage_id,
        stage_name: stage.name,
        version: newVersion,
        kind,
        original_filename,
        link_url,
      },
    });

    revalidatePath('/dashboard/peserta/submission');
    revalidatePath('/dashboard/peserta');
    revalidatePath('/dashboard/peserta/kompetisi');
    revalidatePath('/dashboard/admin/submission');
    revalidatePath('/dashboard/admin/penilaian');

    return {
      success: true,
      data: {
        submission_id: newSub.id,
        version: newVersion,
      },
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Terjadi kegagalan server.';
    return { success: false, error: msg };
  }
}

/**
 * Server Action: Menghapus Karya Peserta dari Supabase (Panitia / Super Admin)
 */
export async function deleteSubmissionAsAdminAction(
  submissionId: string
): Promise<ActionResult> {
  try {
    const actor = await requirePermission('assignments.manage');
    const idParse = z.string().uuid('ID karya tidak valid.').safeParse(submissionId);
    if (!idParse.success) {
      return { success: false, error: 'ID karya tidak valid.' };
    }

    const admin = createAdminClient();
    const { data: sub, error: fetchErr } = await admin
      .from('submissions')
      .select(`
        id,
        registration_id,
        stage_id,
        version,
        is_latest,
        storage_path,
        original_filename,
        stage:stages!submissions_stage_id_fkey ( scores_locked_at ),
        registration:registrations!submissions_registration_id_fkey ( competition_id )
      `)
      .eq('id', idParse.data)
      .maybeSingle();

    if (fetchErr || !sub) {
      return { success: false, error: 'Data karya tidak ditemukan di database.' };
    }

    const stageObj = (Array.isArray(sub.stage) ? sub.stage[0] : sub.stage) as {
      scores_locked_at?: string | null;
    } | null;
    if (stageObj?.scores_locked_at) {
      return {
        success: false,
        error: 'Penilaian tahap ini telah dikunci. Karya tidak dapat dihapus.',
      };
    }

    const { error: delErr } = await admin
      .from('submissions')
      .delete()
      .eq('id', idParse.data);

    if (delErr) {
      return { success: false, error: `Gagal menghapus karya: ${delErr.message}` };
    }

    // Jika yang dihapus adalah versi terbaru, promosikan versi sebelumnya (jika ada) menjadi is_latest = true
    if (sub.is_latest) {
      const { data: prevSub } = await admin
        .from('submissions')
        .select('id')
        .eq('registration_id', sub.registration_id)
        .eq('stage_id', sub.stage_id)
        .order('version', { ascending: false })
        .limit(1)
        .maybeSingle();

      if (prevSub) {
        await admin
          .from('submissions')
          .update({ is_latest: true })
          .eq('id', prevSub.id);
      }
    }

    // Bersihkan berkas fisik di Supabase Storage jika ada
    if (sub.storage_path) {
      await admin.storage.from('submissions').remove([sub.storage_path]);
    }

    const regObj = (Array.isArray(sub.registration) ? sub.registration[0] : sub.registration) as {
      competition_id?: string;
    } | null;

    await admin.from('audit_logs').insert({
      actor_id: actor.id,
      actor_role: actor.role,
      action: 'submission.delete',
      entity_type: 'submissions',
      entity_id: sub.id,
      competition_id: regObj?.competition_id ?? null,
      payload: {
        registration_id: sub.registration_id,
        stage_id: sub.stage_id,
        version: sub.version,
        original_filename: sub.original_filename,
      },
    });

    revalidatePath('/dashboard/admin/submission');
    revalidatePath('/dashboard/admin/penilaian');
    revalidatePath('/dashboard/peserta/submission');
    revalidatePath('/dashboard/peserta');

    return { success: true };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Gagal menghapus karya.';
    return { success: false, error: msg };
  }
}
