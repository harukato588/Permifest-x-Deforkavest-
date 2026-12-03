'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Modal } from '@/components/ui/modal';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/status-badge';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { EmptyState } from '@/components/dashboard/EmptyState';
import { formatDateWIB } from '@/lib/utils';
import { uploadFileDirectly, getFileDownloadUrl } from '@/lib/supabase/storage-client';
import { submitWorkAction } from '@/features/submissions/actions';
import type { RegistrationWithRelations, StageSnapshot } from '@/features/registrations/queries';
import type { SubmissionRow } from '@/features/submissions/queries';
import {
  UploadSimple,
  FileText,
  Link as LinkIcon,
  Clock,
  ArrowSquareOut,
  DownloadSimple,
  CheckCircle,
  Lock,
} from '@phosphor-icons/react';

interface Props {
  initialRegistrations: RegistrationWithRelations[];
  initialSubmissions: SubmissionRow[];
}

function getStageStatus(stage: StageSnapshot): {
  isOpen: boolean;
  isLocked: boolean;
  label: string;
  variant: 'success' | 'neutral' | 'warning';
} {
  if (stage.scores_locked_at) {
    return { isOpen: false, isLocked: true, label: 'Penilaian Dikunci', variant: 'neutral' };
  }
  const now = Date.now();
  const startsAt = stage.starts_at ? new Date(stage.starts_at).getTime() : null;
  const deadline = stage.submission_deadline || stage.ends_at;
  const closesAt = deadline ? new Date(deadline).getTime() : null;

  if (startsAt && startsAt > now) {
    return { isOpen: false, isLocked: false, label: 'Belum Dibuka', variant: 'neutral' };
  }
  if (closesAt && closesAt < now) {
    return { isOpen: false, isLocked: true, label: 'Ditutup', variant: 'warning' };
  }
  return { isOpen: true, isLocked: false, label: 'Tahap Berjalan', variant: 'success' };
}

function isFigmaSubmission(reg: RegistrationWithRelations | undefined): boolean {
  if (!reg?.competition) return false;
  const cfg = reg.competition.submission_config;
  return (
    reg.competition.slug === 'uiux' ||
    cfg?.link_type === 'figma' ||
    Boolean(cfg?.accepts?.includes('link')) ||
    Boolean(cfg?.accepts?.includes('figma_url'))
  );
}

export function PesertaSubmissionClient({ initialRegistrations, initialSubmissions }: Props) {
  const router = useRouter();
  const [submissions, setSubmissions] = useState<SubmissionRow[]>(initialSubmissions);

  // Semua kompetisi akademik yang didaftarkan peserta
  const myAcademicRegistrations = initialRegistrations.filter(
    (r) => r.status !== 'cancelled' && r.competition && r.competition.kind === 'academic'
  );

  const [modalOpen, setModalOpen] = useState(false);
  const [activeRegId, setActiveRegId] = useState<string | null>(null);
  const [activeStageId, setActiveStageId] = useState<string | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileName, setFileName] = useState('');
  const [figmaLink, setFigmaLink] = useState('');
  const [notes, setNotes] = useState('');
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const selectedReg = initialRegistrations.find((r) => r.id === activeRegId);
  const isFigmaRequired = isFigmaSubmission(selectedReg);
  const maxFileSizeMb = selectedReg?.competition?.submission_config?.max_mb || 25;

  const openSubmitModal = (regId: string, stageId: string) => {
    setActiveRegId(regId);
    setActiveStageId(stageId);
    setSelectedFile(null);
    setFileName('');
    setFigmaLink('');
    setNotes('');
    setUploadProgress(null);
    setModalError(null);
    setModalOpen(true);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > maxFileSizeMb * 1024 * 1024) {
      setModalError(`Ukuran berkas melebihi batas maksimal ${maxFileSizeMb} MB untuk lomba ini.`);
      return;
    }

    setModalError(null);
    setSelectedFile(file);
    if (!fileName) {
      setFileName(file.name);
    }
  };

  const handleDownloadOwnWork = async (sub: SubmissionRow) => {
    if (!sub.storage_path) return;
    setDownloadingId(sub.id);
    setErrorBanner(null);
    try {
      const res = await getFileDownloadUrl('submissions', sub.storage_path, {
        expiresInSeconds: 300,
        isDownload: true,
      });
      if (!res.success || !res.url) {
        setErrorBanner(res.error || 'Gagal membuat tautan unduhan berkas.');
        return;
      }
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch {
      setErrorBanner('Gagal mengunduh berkas karya. Silakan coba lagi.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeRegId || !activeStageId) return;

    setSubmitting(true);
    setModalError(null);
    setUploadProgress(null);

    try {
      let finalStoragePath: string | undefined = undefined;

      // Unggah berkas ke bucket submissions jika bukan lomba link, atau jika peserta melampirkan dokumen penjelasan prototipe
      if (!isFigmaRequired && !selectedFile) {
        throw new Error('Silakan pilih berkas dokumen karya (PDF, DOCX, atau ZIP) terlebih dahulu.');
      }

      if (selectedFile) {
        setUploadProgress(15);
        const uploadRes = await uploadFileDirectly(selectedFile, {
          bucket: 'submissions',
          registrationId: activeRegId,
          stageId: activeStageId,
          competitionId: selectedReg?.competition?.id,
          onProgress: (pct) => setUploadProgress(pct),
        });

        if (!uploadRes.success || !uploadRes.storagePath) {
          throw new Error(uploadRes.error || 'Gagal mengunggah berkas karya ke penyimpanan Supabase.');
        }

        finalStoragePath = uploadRes.storagePath;
      }

      const finalOriginalName = fileName.trim() || selectedFile?.name;
      const subRes = await submitWorkAction({
        registration_id: activeRegId,
        stage_id: activeStageId,
        kind: isFigmaRequired ? 'link' : 'file',
        storage_path: finalStoragePath,
        original_filename: finalStoragePath ? finalOriginalName : undefined,
        mime: finalStoragePath ? selectedFile?.type || undefined : undefined,
        size_bytes: finalStoragePath ? selectedFile?.size || undefined : undefined,
        link_url: isFigmaRequired ? figmaLink.trim() : undefined,
        notes: notes.trim() || undefined,
      });

      if (!subRes.success || !subRes.data) {
        throw new Error(subRes.error || 'Gagal menyimpan karya ke sistem.');
      }

      const stageObj = selectedReg?.competition?.stages.find((st) => st.id === activeStageId);
      const newSub: SubmissionRow = {
        id: subRes.data.submission_id,
        registration_id: activeRegId,
        stage_id: activeStageId,
        version: subRes.data.version,
        is_latest: true,
        kind: isFigmaRequired ? 'link' : 'file',
        storage_path: finalStoragePath ?? null,
        original_filename: finalStoragePath ? (finalOriginalName ?? null) : null,
        mime: finalStoragePath ? selectedFile?.type || null : null,
        size_bytes: finalStoragePath ? selectedFile?.size || null : null,
        link_url: isFigmaRequired ? figmaLink.trim() : null,
        notes: notes.trim() || null,
        submitted_at: new Date().toISOString(),
        stage_name: stageObj?.name || 'Tahapan',
        competition_id: selectedReg?.competition?.id,
        competition_name: selectedReg?.competition?.name,
        competition_slug: selectedReg?.competition?.slug,
      };

      setSubmissions((prev) => [
        newSub,
        ...prev.map((item) =>
          item.registration_id === activeRegId && item.stage_id === activeStageId
            ? { ...item, is_latest: false }
            : item
        ),
      ]);

      setModalOpen(false);
      setSelectedFile(null);
      setSuccessBanner(
        `Karya versi v${subRes.data.version} untuk "${selectedReg?.competition?.name}" berhasil dikumpulkan dan tersimpan ke database!`
      );
      router.refresh();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Gagal mengirimkan karya';
      setModalError(message);
    } finally {
      setSubmitting(false);
      setUploadProgress(null);
    }
  };

  return (
    <div className="space-y-6">
      {successBanner && (
        <Alert variant="success" onClose={() => setSuccessBanner(null)}>
          <AlertTitle>Pengumpulan Berhasil</AlertTitle>
          <AlertDescription>{successBanner}</AlertDescription>
        </Alert>
      )}
      {errorBanner && (
        <Alert variant="destructive" onClose={() => setErrorBanner(null)}>
          <AlertTitle>Gagal</AlertTitle>
          <AlertDescription>{errorBanner}</AlertDescription>
        </Alert>
      )}

      {myAcademicRegistrations.length === 0 ? (
        <EmptyState
          icon={<FileText className="w-7 h-7 text-primary" weight="duotone" />}
          title="Tidak Ada Kompetisi Berbasis Karya"
          description="Anda belum mendaftar di cabang lomba akademik (Esai, UI/UX, IT System Architecture). Silakan mendaftar terlebih dahulu."
          action={
            <Link href="/kompetisi">
              <Button variant="primary">Lihat Daftar Lomba</Button>
            </Link>
          }
        />
      ) : (
        myAcademicRegistrations.map((reg) => {
          const comp = reg.competition;
          const currentSubmissions = submissions.filter((s) => s.registration_id === reg.id);
          const isPaymentVerified =
            reg.status === 'registered' ||
            reg.payment?.status === 'verified' ||
            (comp?.registration_fee ?? 0) === 0;

          return (
            <Card key={reg.id} className="overflow-hidden border-border bg-card">
              <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-border">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-base font-bold text-foreground">
                      {comp?.name}
                    </CardTitle>
                    <Badge variant="primary">
                      {comp?.participation_type === 'team' ? 'TIM' : 'INDIVIDU'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    Format Pengumpulan:{' '}
                    <strong className="text-foreground">
                      {isFigmaSubmission(reg)
                        ? 'Tautan Desain Figma + Dokumen Penjelasan Prototipe (PDF/DOCX)'
                        : `${(comp?.submission_config?.accepts || ['pdf', 'docx']).join(', ').toUpperCase()} (Maks. ${comp?.submission_config?.max_mb || 25} MB)`}
                    </strong>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted-foreground font-mono">Status Bayar:</span>
                  {reg.payment ? (
                    <StatusBadge status={reg.payment.status} domain="payment" />
                  ) : (
                    <Badge variant="success" size="sm">Terdaftar</Badge>
                  )}
                </div>
              </CardHeader>

              <CardContent className="space-y-4 pt-4">
                {!isPaymentVerified && (
                  <Alert variant="warning">
                    <AlertDescription className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <span>
                        Pengumpulan karya akan terbuka otomatis setelah pembayaran Anda diverifikasi oleh panitia.
                      </span>
                      <Link href="/dashboard/peserta/pembayaran">
                        <Button size="sm" variant="outline">
                          Cek Status Pembayaran
                        </Button>
                      </Link>
                    </AlertDescription>
                  </Alert>
                )}

                <div className="space-y-3">
                  {(comp?.stages || []).length === 0 ? (
                    <div className="text-xs text-muted-foreground p-3 rounded-lg bg-muted/40 border border-border">
                      Tahapan pengumpulan karya untuk cabang ini belum dikonfigurasi oleh panitia.
                    </div>
                  ) : (
                    comp?.stages.map((stage) => {
                      const stageSubs = currentSubmissions.filter((s) => s.stage_id === stage.id);
                      const stageSub = stageSubs.find((s) => s.is_latest) || stageSubs[0];
                      const status = getStageStatus(stage);
                      const deadlineText = stage.submission_deadline || stage.ends_at;

                      return (
                        <div
                          key={stage.id}
                          className="p-4 rounded-xl bg-accent/30 border border-border space-y-3"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <h4 className="text-sm font-bold text-foreground">
                                  Tahap: {stage.name}
                                </h4>
                                <Badge variant={status.variant} size="sm">
                                  {status.label}
                                </Badge>
                              </div>
                              {deadlineText && (
                                <div className="text-xs text-muted-foreground flex items-center gap-1.5 mt-1 font-mono">
                                  <Clock className="w-3.5 h-3.5 text-primary" />
                                  <span>Batas Pengumpulan: {formatDateWIB(deadlineText)}</span>
                                </div>
                              )}
                            </div>

                            <div>
                              {!isPaymentVerified ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled
                                  title="Karya hanya dapat dikumpulkan setelah pembayaran diverifikasi oleh panitia."
                                >
                                  Menunggu Verifikasi Bayar
                                </Button>
                              ) : status.isLocked ? (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled
                                  leftIcon={<Lock className="w-4 h-4" />}
                                >
                                  {status.label}
                                </Button>
                              ) : !status.isOpen ? (
                                <Button size="sm" variant="secondary" disabled>
                                  Tahapan Belum Dibuka
                                </Button>
                              ) : (
                                <Button
                                  size="sm"
                                  variant="primary"
                                  leftIcon={<UploadSimple className="w-4 h-4" weight="bold" />}
                                  onClick={() => openSubmitModal(reg.id, stage.id)}
                                >
                                  {stageSub
                                    ? `Unggah Versi Baru (v${stageSub.version + 1})`
                                    : 'Kumpul Karya'}
                                </Button>
                              )}
                            </div>
                          </div>

                          {/* Detail Berkas Terakhir yang Diserahkan */}
                          {stageSub ? (
                            <div className="p-3.5 rounded-lg bg-card border border-border space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-xs font-semibold text-foreground">
                                  {stageSub.kind === 'link' ? (
                                    <LinkIcon className="w-4 h-4 text-primary" />
                                  ) : (
                                    <FileText className="w-4 h-4 text-primary" />
                                  )}
                                  <span>
                                    {stageSub.kind === 'link'
                                      ? 'Tautan Desain Figma'
                                      : stageSub.original_filename || 'Berkas Karya'}
                                  </span>
                                  <Badge variant="primary" size="sm">
                                    v{stageSub.version}
                                  </Badge>
                                  <span className="inline-flex items-center gap-1 text-emerald-500 font-medium">
                                    <CheckCircle size={14} weight="fill" /> Terkumpul
                                  </span>
                                </div>
                                <span className="text-[11px] text-muted-foreground font-mono">
                                  Diunggah: {formatDateWIB(stageSub.submitted_at)}
                                </span>
                              </div>

                              {stageSub.link_url && (
                                <a
                                  href={stageSub.link_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-xs text-primary hover:underline flex items-center gap-1 break-all font-mono"
                                >
                                  <span>{stageSub.link_url}</span>
                                  <ArrowSquareOut className="w-3.5 h-3.5 shrink-0" />
                                </a>
                              )}

                              {stageSub.storage_path && (
                                <div>
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    isLoading={downloadingId === stageSub.id}
                                    leftIcon={<DownloadSimple className="w-3.5 h-3.5" />}
                                    onClick={() => handleDownloadOwnWork(stageSub)}
                                  >
                                    Unduh Berkas Terunggah
                                  </Button>
                                </div>
                              )}

                              {stageSub.notes && (
                                <p className="text-xs text-muted-foreground italic">
                                  Catatan pengantar: &quot;{stageSub.notes}&quot;
                                </p>
                              )}
                            </div>
                          ) : (
                            <div className="text-xs text-muted-foreground italic p-3 rounded-lg bg-card/60 border border-border">
                              Belum ada berkas karya yang dikumpulkan untuk tahap ini.
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })
      )}

      {/* Modal Form Submission */}
      <Modal
        isOpen={modalOpen}
        onClose={() => !submitting && setModalOpen(false)}
        title="Formulir Penyerahan Karya"
        description="Pastikan karya mematuhi batasan format, ukuran berkas, dan kaidah orisinalitas."
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {modalError && (
            <Alert variant="destructive" onClose={() => setModalError(null)}>
              <AlertTitle>Gagal Menyimpan</AlertTitle>
              <AlertDescription>{modalError}</AlertDescription>
            </Alert>
          )}
          {isFigmaRequired ? (
            <>
              <Input
                label="Tautan Karya / Prototipe (Public Viewable)"
                type="url"
                required
                placeholder="https://www.figma.com/... atau Google Drive / Canva / lainnya"
                value={figmaLink}
                onChange={(e) => setFigmaLink(e.target.value)}
                helperText="Bisa menggunakan tautan Figma, Google Drive, Canva, atau platform lainnya (HTTPS). Pastikan akses disetel ke 'Anyone with the link can view'."
              />

              <div>
                <label className="block text-xs font-medium text-foreground mb-1.5">
                  Dokumen Penjelasan Prototipe / Case Study (PDF, DOCX, maks. {maxFileSizeMb} MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.docx,.zip,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/zip,application/x-zip-compressed"
                  onChange={handleFileChange}
                  disabled={submitting}
                  className="w-full text-xs text-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-primary file:text-primary-foreground hover:file:opacity-90 cursor-pointer disabled:opacity-50"
                />
                <p className="text-[11px] text-muted-foreground mt-1">
                  Unggah dokumen penjelasan alur, fitur, atau studi kasus prototipe UI/UX kamu.
                </p>
                {selectedFile && (
                  <p className="text-[11px] text-primary mt-1 font-medium">
                    Dipilih: {selectedFile.name} ({(selectedFile.size / (1024 * 1024)).toFixed(2)} MB)
                  </p>
                )}
              </div>
            </>
          ) : (
            <>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1.5">
                  Pilih Berkas Dokumen Karya (PDF, DOCX, ZIP, maks. {maxFileSizeMb} MB)
                </label>
                <input
                  type="file"
                  accept=".pdf,.docx,.zip,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/zip,application/x-zip-compressed"
                  onChange={handleFileChange}
                  disabled={submitting}
                  className="w-full text-xs text-foreground file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-primary file:text-primary-foreground hover:file:opacity-90 cursor-pointer disabled:opacity-50"
                />
                {selectedFile && (
                  <p className="text-[11px] text-muted-foreground mt-1">
                    Ukuran: {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB • Tipe:{' '}
                    {selectedFile.type || 'file'}
                  </p>
                )}
              </div>

              <Input
                label="Nama Judul Dokumen (Opsional)"
                placeholder="Contoh: Esai_CyberSecurity_NamaPeserta.pdf"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                disabled={submitting}
              />
            </>
          )}

          {uploadProgress !== null && (
            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground font-mono">
                <span>Mengunggah dokumen ke Supabase Storage...</span>
                <span>{uploadProgress}%</span>
              </div>
              <div className="h-1.5 w-full bg-border rounded-full overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-300"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-foreground mb-1.5">
              Catatan Pengantar untuk Dewan Juri (Opsional)
            </label>
            <textarea
              rows={3}
              className="w-full bg-card border border-border rounded-lg p-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary resize-none"
              placeholder="Jelaskan ringkasan pendekatan metodologi atau lampiran diagram sistem..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={submitting}
            />
          </div>

          <Alert variant="info">
            <AlertTitle>Ketentuan Versi</AlertTitle>
            <AlertDescription>
              Peserta dapat mengunggah ulang versi terbaru kapan saja sebelum batas waktu penutupan. Versi terakhir yang akan dinilai juri.
            </AlertDescription>
          </Alert>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-border">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setModalOpen(false)}
              disabled={submitting}
            >
              Batal
            </Button>
            <Button
              type="submit"
              variant="primary"
              isLoading={submitting}
              leftIcon={<UploadSimple size={16} weight="bold" />}
            >
              {submitting ? 'Mengirim...' : 'Kirim Karya'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
