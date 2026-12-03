'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft,
  ArrowSquareOut,
  DownloadSimple,
  FileText,
  CheckCircle,
  FloppyDisk,
  Lock,
} from '@phosphor-icons/react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { JudgeWorkspaceData } from '@/features/judging/queries';
import { submitJudgeScoresAction } from '@/features/judging/actions';
import { getAssignedSubmissionDownloadUrlAction } from './actions';

interface AssignedWorkDetailProps {
  work: JudgeWorkspaceData;
}

function statusLabel(status: JudgeWorkspaceData['status']) {
  if (status === 'submitted') return 'Penilaian dikirim';
  if (status === 'in_progress') return 'Draf tersimpan';
  return 'Menunggu penilaian';
}

function statusVariant(status: JudgeWorkspaceData['status']) {
  if (status === 'submitted') return 'success';
  if (status === 'in_progress') return 'info';
  return 'neutral';
}

export function AssignedWorkDetail({ work }: AssignedWorkDetailProps) {
  const router = useRouter();
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const [scores, setScores] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const c of work.criteria) {
      init[c.id] = c.current_score !== null ? String(c.current_score) : '';
    }
    return init;
  });
  const [comments, setComments] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const c of work.criteria) {
      init[c.id] = c.current_comment || '';
    }
    return init;
  });
  const [generalComment, setGeneralComment] = useState(work.generalComment || '');
  const [savingMode, setSavingMode] = useState<'in_progress' | 'submitted' | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  const safeLinkUrl = work.linkUrl && /^https?:\/\//i.test(work.linkUrl) ? work.linkUrl : null;

  const totalWeightedScore = useMemo(() => {
    if (work.criteria.length === 0) return 0;
    let sum = 0;
    for (const c of work.criteria) {
      const num = parseFloat(scores[c.id] || '0');
      if (!Number.isNaN(num) && c.max_score > 0) {
        const clamped = Math.max(0, Math.min(num, c.max_score));
        sum += (clamped / c.max_score) * c.weight;
      }
    }
    return Math.round(sum * 100) / 100;
  }, [work.criteria, scores]);

  const handleDownload = async () => {
    setDownloading(true);
    setDownloadError(null);
    try {
      const result = await getAssignedSubmissionDownloadUrlAction(work.assignmentId);
      if (!result.success || !result.url) {
        setDownloadError(result.error || 'Tautan unduhan tidak tersedia. Coba lagi.');
        return;
      }
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch {
      setDownloadError('Karya gagal diunduh. Coba muat ulang halaman, lalu ulangi.');
    } finally {
      setDownloading(false);
    }
  };

  const handleSave = async (mode: 'in_progress' | 'submitted') => {
    setSaveError(null);
    setSaveSuccess(null);

    if (work.criteria.length === 0) {
      setSaveError('Kriteria rubrik untuk lomba ini belum tersedia.');
      return;
    }

    const parsedScores: Array<{ criterion_id: string; score: number; comment?: string }> = [];
    for (const c of work.criteria) {
      const rawVal = (scores[c.id] ?? '').trim();
      if (rawVal === '') {
        if (mode === 'submitted') {
          setSaveError(`Nilai untuk kriteria "${c.name}" wajib diisi sebelum mengirim penilaian final.`);
          return;
        }
        continue;
      }
      const num = Number(rawVal);
      if (Number.isNaN(num) || num < 0 || num > c.max_score) {
        setSaveError(`Nilai "${c.name}" harus berupa angka antara 0 hingga ${c.max_score}.`);
        return;
      }
      parsedScores.push({
        criterion_id: c.id,
        score: num,
        comment: comments[c.id]?.trim() || undefined,
      });
    }

    if (parsedScores.length === 0) {
      setSaveError('Isi minimal satu nilai kriteria sebelum menyimpan.');
      return;
    }

    setSavingMode(mode);
    try {
      const res = await submitJudgeScoresAction({
        assignment_id: work.assignmentId,
        status: mode,
        general_comment: generalComment.trim() || undefined,
        scores: parsedScores,
      });

      if (!res.success) {
        setSaveError(res.error || 'Gagal menyimpan penilaian.');
        return;
      }

      setSaveSuccess(
        mode === 'submitted'
          ? `Penilaian final untuk ${work.anonymousId} berhasil dikirim dengan skor berbobot ${totalWeightedScore}.`
          : 'Draf penilaian berhasil disimpan.'
      );
      router.refresh();
    } catch {
      setSaveError('Terjadi kesalahan jaringan saat menyimpan penilaian.');
    } finally {
      setSavingMode(null);
    }
  };

  return (
    <div className="space-y-5">
      <Link
        href="/dashboard/juri/penugasan"
        className="inline-flex min-h-11 items-center gap-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <ArrowLeft size={18} aria-hidden="true" />
        Kembali ke penugasan
      </Link>

      {work.isLocked && (
        <Alert variant="warning">
          <AlertTitle className="flex items-center gap-1.5">
            <Lock size={16} weight="bold" /> Penilaian Tahap Ini Telah Dikunci
          </AlertTitle>
          <AlertDescription>
            Panitia telah mengunci nilai pada tahap {work.stageName}. Nilai tidak dapat diubah kembali.
          </AlertDescription>
        </Alert>
      )}

      {downloadError && (
        <Alert variant="destructive" onClose={() => setDownloadError(null)}>
          <AlertDescription>
            <strong>Karya belum bisa dibuka.</strong> {downloadError}
          </AlertDescription>
        </Alert>
      )}

      {/* Kartu Informasi Karya (Anonim) */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={statusVariant(work.status)}>{statusLabel(work.status)}</Badge>
            <Badge variant="primary">{work.competitionName}</Badge>
            <Badge variant="neutral">{work.stageName}</Badge>
          </div>
          <CardTitle className="mt-2 break-words">{work.anonymousId}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            <span>Versi karya v{work.version}</span>
            {work.originalFilename && (
              <>
                <span>•</span>
                <span className="font-mono text-xs text-foreground">{work.originalFilename}</span>
              </>
            )}
          </div>

          {work.participantNotes && (
            <div className="p-3.5 rounded-lg bg-muted/40 border border-border text-xs">
              <span className="font-semibold text-foreground block mb-1">Catatan Pengantar Karya:</span>
              <p className="text-muted-foreground whitespace-pre-wrap">{work.participantNotes}</p>
            </div>
          )}

          <div className="flex flex-col gap-3 sm:flex-row">
            {safeLinkUrl && (
              <a
                href={safeLinkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-md)] border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:border-primary hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:bg-muted sm:w-auto"
              >
                <ArrowSquareOut size={18} aria-hidden="true" />
                Buka tautan Figma
              </a>
            )}
            {work.hasFile && (
              <Button
                type="button"
                variant="primary"
                className="w-full sm:w-auto"
                leftIcon={<DownloadSimple size={18} />}
                isLoading={downloading}
                onClick={handleDownload}
              >
                Unduh berkas karya
              </Button>
            )}
            {!safeLinkUrl && !work.hasFile && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <FileText size={18} aria-hidden="true" />
                Berkas karya belum tersedia.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Form Penilaian Rubrik */}
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-border pb-4">
          <div>
            <CardTitle>Lembar Penilaian Rubrik</CardTitle>
            <p className="text-xs text-muted-foreground mt-1">
              Masukkan nilai per kriteria sesuai rubrik lomba. Skor akhir dihitung otomatis berdasarkan bobot.
            </p>
          </div>
          <div className="px-4 py-2.5 rounded-xl bg-primary/10 border border-primary/30 text-right shrink-0">
            <span className="text-[11px] uppercase tracking-wider font-mono text-muted-foreground block">
              Total Skor Berbobot
            </span>
            <span className="text-2xl font-bold font-mono text-primary tabular-nums">
              {totalWeightedScore}
            </span>
          </div>
        </CardHeader>

        <CardContent className="space-y-5 pt-5">
          {saveError && (
            <Alert variant="destructive" onClose={() => setSaveError(null)}>
              <AlertTitle>Gagal Menyimpan</AlertTitle>
              <AlertDescription>{saveError}</AlertDescription>
            </Alert>
          )}
          {saveSuccess && (
            <Alert variant="success" onClose={() => setSaveSuccess(null)}>
              <AlertTitle>Berhasil</AlertTitle>
              <AlertDescription>{saveSuccess}</AlertDescription>
            </Alert>
          )}

          {work.criteria.length === 0 ? (
            <Alert variant="warning">
              <AlertDescription>
                Panitia belum menambahkan kriteria rubrik untuk cabang lomba ini.
              </AlertDescription>
            </Alert>
          ) : (
            <>
              <div className="space-y-4">
                {work.criteria.map((c, idx) => (
                  <div
                    key={c.id}
                    className="p-4 rounded-xl bg-muted/30 border border-border space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-mono text-muted-foreground">#{idx + 1}</span>
                          <h3 className="text-sm font-bold text-foreground">{c.name}</h3>
                          <Badge variant="primary" size="sm">
                            Bobot {c.weight}%
                          </Badge>
                        </div>
                        {c.description && (
                          <p className="text-xs text-muted-foreground mt-1">{c.description}</p>
                        )}
                      </div>

                      <div className="sm:w-36 shrink-0">
                        <label
                          htmlFor={`score-${c.id}`}
                          className="block text-[11px] font-medium text-muted-foreground mb-1"
                        >
                          Nilai (0 – {c.max_score})
                        </label>
                        <input
                          id={`score-${c.id}`}
                          type="number"
                          min={0}
                          max={c.max_score}
                          step="0.5"
                          disabled={work.isLocked || savingMode !== null}
                          value={scores[c.id] ?? ''}
                          onChange={(e) =>
                            setScores((prev) => ({ ...prev, [c.id]: e.target.value }))
                          }
                          placeholder="0 - 100"
                          className="w-full h-10 px-3 rounded-lg bg-card border border-border text-sm font-mono font-semibold text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor={`comment-${c.id}`}
                        className="block text-[11px] font-medium text-muted-foreground mb-1"
                      >
                        Komentar / Evaluasi Kriteria (Opsional)
                      </label>
                      <textarea
                        id={`comment-${c.id}`}
                        rows={2}
                        disabled={work.isLocked || savingMode !== null}
                        value={comments[c.id] ?? ''}
                        onChange={(e) =>
                          setComments((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        placeholder="Catatan kekuatan atau hal yang perlu diperbaiki pada aspek ini..."
                        className="w-full p-2.5 rounded-lg bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring resize-none disabled:opacity-60"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div>
                <label
                  htmlFor="general-comment"
                  className="block text-xs font-medium text-foreground mb-1.5"
                >
                  Kesimpulan / Komentar Umum Dewan Juri (Opsional)
                </label>
                <textarea
                  id="general-comment"
                  rows={3}
                  disabled={work.isLocked || savingMode !== null}
                  value={generalComment}
                  onChange={(e) => setGeneralComment(e.target.value)}
                  placeholder="Ringkasan evaluasi keseluruhan terhadap karya peserta..."
                  className="w-full p-3 rounded-lg bg-card border border-border text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring resize-none disabled:opacity-60"
                />
              </div>

              {!work.isLocked && (
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-end gap-3 pt-3 border-t border-border">
                  <Button
                    type="button"
                    variant="outline"
                    leftIcon={<FloppyDisk size={16} />}
                    isLoading={savingMode === 'in_progress'}
                    disabled={savingMode !== null}
                    onClick={() => handleSave('in_progress')}
                  >
                    Simpan Draf
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    leftIcon={<CheckCircle size={16} weight="bold" />}
                    isLoading={savingMode === 'submitted'}
                    disabled={savingMode !== null}
                    onClick={() => handleSave('submitted')}
                  >
                    {work.status === 'submitted' ? 'Perbarui Penilaian Final' : 'Kirim Penilaian Final'}
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
