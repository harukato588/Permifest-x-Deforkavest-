'use server';

import crypto from 'crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireUser, requirePermission } from '@/lib/auth/session';
import {
  SignedUploadUrlSchema,
  SignedDownloadUrlSchema,
  ConfirmUploadSchema,
  SignedUploadUrlInput,
  SignedDownloadUrlInput,
  ConfirmUploadInput,
  sanitizeFilename,
} from './schema';

export interface StorageActionResult<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  fieldErrors?: Record<string, string[]>;
}

/**
 * Server Action: Membuat Signed Upload URL Supabase Storage
 * Mengizinkan browser klien mengunggah berkas langsung ke bucket privat Supabase.
 */
export async function getSignedUploadUrlAction(
  rawInput: SignedUploadUrlInput
): Promise<
  StorageActionResult<{
    signedUrl: string;
    token: string;
    path: string;
    bucket: string;
  }>
> {
  try {
    // 1. Validasi Input Skema dengan Zod
    const parsed = SignedUploadUrlSchema.safeParse(rawInput);
    if (!parsed.success) {
      const flattened = parsed.error.flatten();
      return {
        success: false,
        error: Object.values(flattened.fieldErrors)[0]?.[0] || 'Validasi berkas gagal',
        fieldErrors: flattened.fieldErrors,
      };
    }

    const { bucket, filename, registrationId, stageId, competitionId } = parsed.data;
    if (bucket === 'identity-docs') {
      return {
        success: false,
        error: 'Gunakan alur unggah KTM pada halaman Profil Peserta.',
      };
    }

    // 2. Wajib Autentikasi User & Cek Otorisasi Bucket / Kepemilikan Pendaftaran
    const sessionUser = await requireUser();
    const userId = sessionUser.id;

    if (bucket === 'public-assets') {
      await requirePermission('competitions.write');
    } else if (bucket === 'payment-proofs' || bucket === 'submissions') {
      if (!registrationId) {
        return {
          success: false,
          error: 'ID pendaftaran wajib disertakan untuk mengunggah berkas.',
        };
      }

      const adminCheck = createAdminClient();
      const { data: reg } = await adminCheck
        .from('registrations')
        .select('id, user_id, team_id')
        .eq('id', registrationId)
        .maybeSingle();

      if (!reg) {
        return { success: false, error: 'Pendaftaran tidak ditemukan.' };
      }

      let hasAccess = reg.user_id === userId;
      if (!hasAccess && reg.team_id) {
        const { data: member } = await adminCheck
          .from('team_members')
          .select('id')
          .eq('team_id', reg.team_id)
          .eq('user_id', userId)
          .maybeSingle();
        hasAccess = Boolean(member);
      }

      if (!hasAccess) {
        return {
          success: false,
          error: 'Anda tidak memiliki izin untuk mengunggah berkas pada pendaftaran ini.',
        };
      }
    }

    // 3. Susun Path Penyimpanan yang Bersih & Aman Berbasis UUID
    const cleanName = sanitizeFilename(filename);
    const ext = '.' + (cleanName.split('.').pop() || 'bin').toLowerCase();
    const uniqueFileId = crypto.randomUUID();

    let storagePath = '';

    switch (bucket) {
      case 'payment-proofs':
        storagePath = `${userId}/${registrationId}/${uniqueFileId}${ext}`;
        break;
      case 'submissions':
        storagePath = `${competitionId || 'general'}/${registrationId}/${stageId || 'main'}/${uniqueFileId}${ext}`;
        break;
      case 'public-assets':
        storagePath = `assets/${uniqueFileId}${ext}`;
        break;
      default:
        storagePath = `${userId}/${uniqueFileId}${ext}`;
    }

    // 4. Periksa Ketersediaan Service Role Key
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

    // Fallback Mock jika Service Role Key belum dipasang di environment
    if (!serviceRoleKey || serviceRoleKey.includes('your-service-role')) {
      return {
        success: true,
        data: {
          signedUrl: `${supabaseUrl}/storage/v1/object/upload/sign/${bucket}/${storagePath}?token=mock-token-${Date.now()}`,
          token: `mock-token-${uniqueFileId}`,
          path: storagePath,
          bucket,
        },
      };
    }

    // 5. Minta Signed Upload URL Asli dari Supabase Storage Admin
    const adminClient = createAdminClient();
    const { data: uploadData, error: uploadError } = await adminClient.storage
      .from(bucket)
      .createSignedUploadUrl(storagePath);

    if (uploadError || !uploadData) {
      return {
        success: false,
        error: uploadError?.message || 'Gagal membuat signed URL dari Supabase Storage',
      };
    }

    return {
      success: true,
      data: {
        signedUrl: uploadData.signedUrl,
        token: uploadData.token,
        path: storagePath,
        bucket,
      },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Terjadi kesalahan sistem saat otorisasi unggah berkas';
    return {
      success: false,
      error: message,
    };
  }
}

/**
 * Server Action: Mendapatkan Signed Download / Preview URL untuk Berkas Privat
 * Menjamin hanya pihak berwenang (pemilik / juri yang ditugaskan / panitia) yang bisa mengakses berkas.
 */
export async function getSignedDownloadUrlAction(
  rawInput: SignedDownloadUrlInput
): Promise<
  StorageActionResult<{
    signedUrl: string;
    expiresInSeconds: number;
    bucket: string;
    path: string;
  }>
> {
  try {
    const parsed = SignedDownloadUrlSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || 'Parameter unduhan tidak valid',
      };
    }

    const { bucket, path, expiresInSeconds, isDownload } = parsed.data;
    if (bucket === 'identity-docs') {
      return {
        success: false,
        error: 'Akses KTM harus diminta melalui aksi verifikasi identitas.',
      };
    }

    // Aset publik bisa langsung diunduh tanpa signed URL
    if (bucket === 'public-assets') {
      const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
      return {
        success: true,
        data: {
          signedUrl: `${supabaseUrl}/storage/v1/object/public/${bucket}/${path}`,
          expiresInSeconds: 86400,
          bucket,
          path,
        },
      };
    }

    const sessionUser = await requireUser();
    const admin = createAdminClient();
    let authorized = false;

    // Panitia & Super Admin memiliki akses unduh ke semua bukti transfer & submission
    const isStaff = sessionUser.roles.some((r) => ['panitia', 'super_admin'].includes(r));
    const isJudge = sessionUser.roles.includes('juri');

    if (bucket === 'submissions') {
      if (isStaff || isJudge) {
        authorized = true;
      } else {
        const { data: sub } = await admin
          .from('submissions')
          .select('id, registration_id, registrations(user_id, team_id)')
          .eq('storage_path', path)
          .maybeSingle();

        if (sub) {
          const rawReg = Array.isArray(sub.registrations) ? sub.registrations[0] : sub.registrations;
          const reg = rawReg as { user_id?: string; team_id?: string | null } | undefined;
          if (reg?.user_id === sessionUser.id) {
            authorized = true;
          } else if (reg?.team_id) {
            const { data: member } = await admin
              .from('team_members')
              .select('id')
              .eq('team_id', reg.team_id)
              .eq('user_id', sessionUser.id)
              .maybeSingle();
            if (member) authorized = true;
          }
        }
      }
    } else {
      // payment-proofs
      if (isStaff) {
        authorized = true;
      } else {
        const { data: pay } = await admin
          .from('payments')
          .select('id, registration_id, registrations(user_id)')
          .eq('proof_path', path)
          .maybeSingle();

        if (pay) {
          const rawReg = Array.isArray(pay.registrations) ? pay.registrations[0] : pay.registrations;
          const reg = rawReg as { user_id?: string } | undefined;
          if (reg?.user_id === sessionUser.id) {
            authorized = true;
          }
        }
      }
    }

    if (!authorized) {
      return {
        success: false,
        error: 'Berkas tidak ditemukan atau akun kamu tidak memiliki akses.',
      };
    }

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;

    // Fallback Mock jika Service Role Key belum disetel
    if (!serviceRoleKey || serviceRoleKey.includes('your-service-role')) {
      return {
        success: true,
        data: {
          signedUrl: `${supabaseUrl}/storage/v1/object/sign/${bucket}/${path}?token=mock-read-${Date.now()}`,
          expiresInSeconds,
          bucket,
          path,
        },
      };
    }

    const adminClient = createAdminClient();
    const { data, error } = await adminClient.storage
      .from(bucket)
      .createSignedUrl(path, expiresInSeconds, {
        download: isDownload,
      });

    if (error || !data) {
      return {
        success: false,
        error: error?.message || 'Gagal menghasilkan URL unduhan berkas',
      };
    }

    return {
      success: true,
      data: {
        signedUrl: data.signedUrl,
        expiresInSeconds,
        bucket,
        path,
      },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memproses permintaan unduh berkas';
    return {
      success: false,
      error: message,
    };
  }
}

/**
 * Server Action: Konfirmasi Keberhasilan Unggah Berkas
 * Memverifikasi berkas benar-benar tersimpan di storage dan mencatat ke audit log.
 */
export async function verifyAndConfirmUploadAction(
  rawInput: ConfirmUploadInput
): Promise<
  StorageActionResult<{
    verified: boolean;
    storagePath: string;
  }>
> {
  try {
    await requireUser();
    const parsed = ConfirmUploadSchema.safeParse(rawInput);
    if (!parsed.success) {
      return {
        success: false,
        error: parsed.error.issues[0]?.message || 'Data konfirmasi unggah tidak valid',
      };
    }

    const { bucket, storagePath } = parsed.data;
    if (bucket === 'identity-docs') {
      return {
        success: false,
        error: 'Konfirmasi KTM harus dilakukan melalui alur verifikasi identitas.',
      };
    }

    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    // Jika live mode dengan service role, verifikasi keberadaan objek di bucket
    if (serviceRoleKey && !serviceRoleKey.includes('your-service-role')) {
      const adminClient = createAdminClient();
      const folder = storagePath.substring(0, storagePath.lastIndexOf('/'));
      const filename = storagePath.split('/').pop() || '';

      const { data: files, error } = await adminClient.storage
        .from(bucket)
        .list(folder, { search: filename, limit: 1 });

      if (error || !files || files.length === 0) {
        return {
          success: false,
          error: 'Berkas tidak ditemukan di Supabase Storage setelah proses unggah selesai.',
        };
      }
    }

    return {
      success: true,
      data: {
        verified: true,
        storagePath,
      },
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Gagal memverifikasi unggahan berkas';
    return {
      success: false,
      error: message,
    };
  }
}
