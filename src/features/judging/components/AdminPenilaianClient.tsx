'use client';

import React, { useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from '@/components/ui/modal';
import { Drawer, DrawerHeader, DrawerTitle, DrawerDescription, DrawerContent, DrawerFooter } from '@/components/ui/drawer';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { EmptyState } from '@/components/dashboard/EmptyState';
import { formatDateShort } from '@/lib/utils';
import { getFileDownloadUrl } from '@/lib/supabase/storage-client';
import {
  assignJudgeAction,
  removeJudgeAssignmentAction,
  toggleStageLockAction,
  toggleStagePublishAction,
} from '@/features/judging/actions';
import type {
  AdminAssignmentSummary,
  AdminJudgingData,
  AdminJudgingSubmission,
} from '@/features/judging/queries';
import {
  UserPlus,
  Lock,
  LockOpen,
  X,
  ClipboardText,
  ShieldWarning,
  DownloadSimple,
  ArrowSquareOut,
  CheckCircle,
  Clock,
  Megaphone,
  EyeSlash,
} from '@phosphor-icons/react';

interface Props {
  initialData: AdminJudgingData;
}

export function AdminPenilaianClient({ initialData }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const subIdParam = searchParams.get('sub_id');

  const submissions = initialData.submissions;
  const competitions = initialData.competitions;
  const [compFilter, setCompFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'unassigned' | 'in_progress' | 'submitted' | 'locked' | 'published'
  >('all');
  const [sortBy, setSortBy] = useState<'latest' | 'score_desc' | 'score_asc'>('latest');

  const publishedStageIds = new Set(
    competitions.flatMap((c) =>
      c.stages.filter((st) => Boolean(st.results_published_at)).map((st) => st.id)
    )
  );

  const [assignDrawerSub, setAssignDrawerSub] = useState<AdminJudgingSubmission | null>(() =>
    subIdParam ? initialData.submissions.find((s) => s.id === subIdParam) ?? null : null
  );
  const [selectedJudgeId, setSelectedJudgeId] = useState<string>('');
  const [assigning, setAssigning] = useState(false);

  const [deleteAssignTarget, setDeleteAssignTarget] = useState<AdminAssignmentSummary | null>(null);
  const [removingAssign, setRemovingAssign] = useState(false);

  const [lockStageTarget, setLockStageTarget] = useState<{
    id: string;
    name: string;
    competitionName: string;
    lock: boolean;
  } | null>(null);
  const [lockingStage, setLockingStage] = useState(false);

  const [publishStageTarget, setPublishStageTarget] = useState<{
    id: string;
    name: string;
    competitionName: string;
    publish: boolean;
  } | null>(null);
  const [publishingStage, setPublishingStage] = useState(false);

  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [alertSuccess, setAlertSuccess] = useState<string | null>(null);
  const [alertError, setAlertError] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  const filteredSubmissions = submissions.filter((s) => {
    if (compFilter !== 'all' && s.competition_id !== compFilter) return false;
    const isLocked = Boolean(s.stage_scores_locked_at);
    const allSubmitted =
      s.assignments.length > 0 && s.assignments.every((a) => a.status === 'submitted');

    if (statusFilter === 'unassigned') return s.assignments.length === 0;
    if (statusFilter === 'in_progress') return s.assignments.length > 0 && !allSubmitted && !isLocked;
    if (statusFilter === 'submitted') return allSubmitted && !isLocked;
    if (statusFilter === 'locked') return isLocked;
    if (statusFilter === 'published') return publishedStageIds.has(s.stage_id);
    return true;
  });

  const sortedSubmissions = [...filteredSubmissions].sort((a, b) => {
    if (sortBy === 'latest') return 0;
    const scoreA = a.average_score;
    const scoreB = b.average_score;
    if (scoreA === null && scoreB === null) return 0;
    if (scoreA === null) return 1;
    if (scoreB === null) return -1;
    return sortBy === 'score_desc' ? scoreB - scoreA : scoreA - scoreB;
  });

  const handleOpenFile = async (sub: AdminJudgingSubmission) => {
    if (sub.kind === 'link' && sub.link_url) {
      window.open(sub.link_url, '_blank', 'noopener,noreferrer');
      return;
    }
    if (!sub.storage_path) return;
    setDownloadingId(sub.id);
    setAlertError(null);
    try {
      const res = await getFileDownloadUrl('submissions', sub.storage_path, {
        expiresInSeconds: 600,
        isDownload: false,
      });
      if (!res.success || !res.url) {
        setAlertError(res.error || 'Gagal membuka berkas karya peserta.');
        return;
      }
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch {
      setAlertError('Gagal memuat berkas karya.');
    } finally {
      setDownloadingId(null);
    }
  };

  const handleAssignSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignDrawerSub || !selectedJudgeId) return;

    setAssigning(true);
    setDrawerError(null);
    try {
      const res = await assignJudgeAction({
        submission_id: assignDrawerSub.id,
        judge_id: selectedJudgeId,
      });
      if (!res.success) {
        setDrawerError(res.error || 'Gagal menugaskan juri.');
        return;
      }
      setAssignDrawerSub(null);
      setSelectedJudgeId('');
      setAlertSuccess('Karya peserta berhasil ditugaskan ke dewan juri!');
      router.refresh();
    } catch {
      setDrawerError('Terjadi kesalahan jaringan saat menugaskan juri.');
    } finally {
      setAssigning(false);
    }
  };

  const handleDeleteAssignConfirm = async () => {
    if (!deleteAssignTarget) return;
    setRemovingAssign(true);
    setAlertError(null);
    try {
      const res = await removeJudgeAssignmentAction({ assignment_id: deleteAssignTarget.id });
      if (!res.success) {
        setAlertError(res.error || 'Gagal mencabut penugasan.');
      } else {
        setAlertSuccess(`Penugasan juri ${deleteAssignTarget.judge_name} berhasil dicabut.`);
        router.refresh();
      }
    } finally {
      setRemovingAssign(false);
      setDeleteAssignTarget(null);
    }
  };

  const handleToggleLockStageConfirm = async () => {
    if (!lockStageTarget) return;
    setLockingStage(true);
    setAlertError(null);
    try {
      const res = await toggleStageLockAction({
        stage_id: lockStageTarget.id,
        lock: lockStageTarget.lock,
      });
      if (!res.success) {
        setAlertError(res.error || 'Gagal mengubah status kunci nilai.');
      } else {
        setAlertSuccess(
          `Penilaian tahap "${lockStageTarget.name}" (${lockStageTarget.competitionName}) berhasil ${lockStageTarget.lock ? 'dikunci' : 'dibuka kembali'
          }.`
        );
        router.refresh();
      }
    } finally {
      setLockingStage(false);
      setLockStageTarget(null);
    }
  };

  const handleTogglePublishStageConfirm = async () => {
    if (!publishStageTarget) return;
    setPublishingStage(true);
    setAlertError(null);
    try {
      const res = await toggleStagePublishAction({
        stage_id: publishStageTarget.id,
        publish: publishStageTarget.publish,
      });
      if (!res.success) {
        setAlertError(res.error || 'Gagal memperbarui status rilis hasil.');
      } else {
        setAlertSuccess(
          `Hasil tahap "${publishStageTarget.name}" (${publishStageTarget.competitionName}) berhasil ${publishStageTarget.publish ? 'dirilis ke peserta & leaderboard publik' : 'ditarik dari publikasi'
          }.`
        );
        router.refresh();
      }
    } finally {
      setPublishingStage(false);
      setPublishStageTarget(null);
    }
  };

  // Eligible judges for selected submission (global juri OR scoped to that competition)
  const eligibleJudges = assignDrawerSub
    ? initialData.judges.filter(
      (j) =>
        j.competition_ids.length === 0 ||
        j.competition_ids.includes(assignDrawerSub.competition_id)
    )
    : [];

  return (
    <div className="space-y-6">
      {alertSuccess && (
        <Alert variant="success" onClose={() => setAlertSuccess(null)}>
          <AlertTitle>Operasi Berhasil</AlertTitle>
          <AlertDescription>{alertSuccess}</AlertDescription>
        </Alert>
      )}
      {alertError && (
        <Alert variant="destructive" onClose={() => setAlertError(null)}>
          <AlertTitle>Gagal</AlertTitle>
          <AlertDescription>{alertError}</AlertDescription>
        </Alert>
      )}

      {/* Kontrol Kunci Nilai per Tahap Lomba */}
      {competitions.length > 0 && (
        <Card className="p-4 border-border bg-card">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground font-mono">
                Status Kunci Penilaian per Tahap
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5">
                Setelah nilai dikunci, juri tidak lagi dapat mengubah skor dan hasil siap dirilis panitia.
              </p>
            </div>
            <Link href="/dashboard/admin/koreksi-darurat">
              <Button
                size="sm"
                variant="outline"
                leftIcon={<ShieldWarning className="w-4 h-4 text-amber-500" />}
              >
                Koreksi Darurat Nilai
              </Button>
            </Link>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {competitions.map((comp) => (
              <div
                key={comp.id}
                className="p-3 rounded-xl bg-muted/30 border border-border space-y-2"
              >
                <p className="text-xs font-bold text-foreground truncate">{comp.name}</p>
                <div className="space-y-1.5">
                  {comp.stages.map((st) => {
                    const isLocked = Boolean(st.scores_locked_at);
                    const isPublished = Boolean(st.results_published_at);
                    return (
                      <div
                        key={st.id}
                        className="flex flex-wrap items-center justify-between gap-2 text-xs py-1"
                      >
                        <span className="text-muted-foreground truncate">{st.name}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            size="sm"
                            variant={isLocked ? 'outline' : 'secondary'}
                            leftIcon={
                              isLocked ? (
                                <LockOpen className="w-3.5 h-3.5" />
                              ) : (
                                <Lock className="w-3.5 h-3.5" />
                              )
                            }
                            onClick={() =>
                              setLockStageTarget({
                                id: st.id,
                                name: st.name,
                                competitionName: comp.name,
                                lock: !isLocked,
                              })
                            }
                          >
                            {isLocked ? 'Buka Kunci' : 'Kunci Nilai'}
                          </Button>
                          <Button
                            size="sm"
                            variant={isPublished ? 'outline' : 'primary'}
                            disabled={!isLocked}
                            title={
                              !isLocked
                                ? 'Kunci nilai terlebih dahulu sebelum merilis hasil.'
                                : isPublished
                                  ? 'Tarik hasil dari halaman publik & peserta'
                                  : 'Rilis hasil ke halaman peserta & leaderboard publik'
                            }
                            leftIcon={
                              isPublished ? (
                                <EyeSlash className="w-3.5 h-3.5" />
                              ) : (
                                <Megaphone className="w-3.5 h-3.5" />
                              )
                            }
                            onClick={() =>
                              setPublishStageTarget({
                                id: st.id,
                                name: st.name,
                                competitionName: comp.name,
                                publish: !isPublished,
                              })
                            }
                          >
                            {isPublished ? 'Tarik Rilis' : 'Rilis Hasil'}
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Tab & Filter bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-card border border-border">
        <div className="flex items-center gap-1 bg-accent/50 p-1 rounded-lg border border-border overflow-x-auto">
          {[
            { id: 'all', label: `Semua (${submissions.length})` },
            { id: 'unassigned', label: 'Belum Ditugaskan' },
            { id: 'in_progress', label: 'Dalam Penilaian' },
            { id: 'submitted', label: 'Selesai Dinilai' },
            { id: 'locked', label: 'Terkunci' },
            { id: 'published', label: 'Dirilis' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                const nextTab = tab.id as typeof statusFilter;
                setStatusFilter(nextTab);
                if (nextTab === 'published' || nextTab === 'locked') {
                  setSortBy('score_desc');
                }
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap min-h-[32px] ${statusFilter === tab.id
                  ? 'bg-card text-foreground shadow-xs border border-border'
                  : 'text-muted-foreground hover:text-foreground'
                }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground font-semibold shrink-0">Urutkan:</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Urutkan daftar nilai"
              className="bg-card border border-border rounded-xl px-3 h-9 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="latest">Terbaru</option>
              <option value="score_desc">Nilai Tertinggi → Terendah</option>
              <option value="score_asc">Nilai Terendah → Tertinggi</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground font-semibold shrink-0">Lomba:</span>
            <select
              value={compFilter}
              onChange={(e) => setCompFilter(e.target.value)}
              aria-label="Filter cabang lomba"
              className="bg-card border border-border rounded-xl px-3 h-9 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
            >
              <option value="all">Semua Cabang Akademik</option>
              {competitions.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {sortedSubmissions.length === 0 ? (
        <EmptyState
          icon={<ClipboardText className="w-7 h-7 text-primary" weight="duotone" />}
          title="Belum Ada Karya yang Masuk"
          description="Karya peserta yang sudah diunggah di halaman Submission Karya akan tampil di sini untuk ditugaskan ke dewan juri."
        />
      ) : (
        <div className="space-y-4">
          {sortedSubmissions.map((sub, idx) => {
            const isLocked = Boolean(sub.stage_scores_locked_at);

            return (
              <Card key={sub.id} className="overflow-hidden border-border bg-card">
                <div className="p-4 sm:p-5">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center justify-center min-w-7 h-6 px-2 rounded-md bg-muted border border-border text-xs font-mono font-bold text-muted-foreground">
                          #{idx + 1}
                        </span>
                        <Badge variant="primary">{sub.competition_name}</Badge>
                        <Badge variant="neutral" size="sm">
                          {sub.stage_name} • v{sub.version}
                        </Badge>
                        {isLocked ? (
                          <Badge variant="success" size="sm" className="gap-1">
                            <Lock className="w-3 h-3" weight="bold" />
                            Nilai Terkunci
                          </Badge>
                        ) : (
                          <Badge variant="neutral" size="sm">
                            Penilaian Aktif
                          </Badge>
                        )}
                      </div>
                      <h4 className="text-base font-bold text-foreground font-[family-name:var(--font-bricolage)]">
                        {sub.kind === 'link'
                          ? 'Tautan Desain Figma Peserta'
                          : sub.original_filename || 'Dokumen Karya'}
                      </h4>
                      <p className="text-xs text-muted-foreground flex items-center gap-1.5 flex-wrap">
                        <span>Peserta:</span>
                        <strong className="text-foreground">{sub.participant_name}</strong>
                        <span>({sub.participant_institution || sub.participant_email})</span>
                        {sub.team_name && (
                          <>
                            <span>•</span>
                            <span>Tim: {sub.team_name}</span>
                          </>
                        )}
                        <span>•</span>
                        <span className="font-mono">{formatDateShort(sub.submitted_at)}</span>
                      </p>
                      {sub.notes && (
                        <p className="text-xs text-muted-foreground italic">
                          Catatan peserta: &quot;{sub.notes}&quot;
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                      {sub.average_score !== null && (
                        <div className="text-right pr-2">
                          <span className="text-[10px] text-muted-foreground block uppercase font-mono">
                            Rata-rata Nilai
                          </span>
                          <span className="text-xl font-bold font-mono text-primary tabular-nums">
                            {sub.average_score}
                          </span>
                        </div>
                      )}

                      {sub.link_url && (
                        <Button
                          size="sm"
                          variant="secondary"
                          leftIcon={<ArrowSquareOut className="w-4 h-4" />}
                          onClick={() => window.open(sub.link_url!, '_blank', 'noopener,noreferrer')}
                        >
                          Buka Figma
                        </Button>
                      )}

                      {sub.storage_path && (
                        <Button
                          size="sm"
                          variant="secondary"
                          isLoading={downloadingId === sub.id}
                          leftIcon={<DownloadSimple className="w-4 h-4" />}
                          onClick={() => handleOpenFile({ ...sub, kind: 'file' })}
                        >
                          Unduh Dokumen
                        </Button>
                      )}

                      <Button
                        size="sm"
                        variant="primary"
                        leftIcon={<UserPlus className="w-4 h-4" weight="bold" />}
                        onClick={() => {
                          setDrawerError(null);
                          setSelectedJudgeId('');
                          setAssignDrawerSub(sub);
                        }}
                        disabled={isLocked}
                      >
                        Tugaskan Juri
                      </Button>
                    </div>
                  </div>

                  {/* Matriks Juri yang Ditugaskan */}
                  <div className="mt-4 pt-3.5 border-t border-border">
                    <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider block mb-2 font-mono">
                      Dewan Juri yang Ditugaskan ({sub.assignments.length}):
                    </span>

                    {sub.assignments.length === 0 ? (
                      <p className="text-xs text-muted-foreground italic">
                        Belum ada juri yang ditugaskan. Klik &quot;Tugaskan Juri&quot; agar karya tampil di dashboard juri untuk dinilai.
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {sub.assignments.map((assign) => {
                          const alreadyAssignedBadge = assign.status === 'submitted';
                          return (
                            <div
                              key={assign.id}
                              className="p-3 rounded-xl bg-accent/30 border border-border text-xs flex items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <span className="font-semibold text-foreground block truncate">
                                  {assign.judge_name}
                                </span>
                                <span className="text-[11px] text-muted-foreground flex items-center gap-1 mt-0.5">
                                  {alreadyAssignedBadge ? (
                                    <>
                                      <CheckCircle size={13} className="text-emerald-500" weight="fill" />
                                      <span>
                                        Skor: <strong className="font-mono text-foreground">{assign.weighted_score ?? '-'}</strong>
                                      </span>
                                    </>
                                  ) : (
                                    <>
                                      <Clock size={13} className="text-amber-500" />
                                      <span>
                                        {assign.status === 'in_progress'
                                          ? `Draf (${assign.weighted_score ?? '-'})`
                                          : 'Menunggu nilai'}
                                      </span>
                                    </>
                                  )}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <Badge
                                  variant={
                                    assign.status === 'submitted'
                                      ? 'success'
                                      : assign.status === 'in_progress'
                                        ? 'info'
                                        : 'neutral'
                                  }
                                  size="sm"
                                >
                                  {assign.status === 'submitted'
                                    ? 'Terkirim'
                                    : assign.status === 'in_progress'
                                      ? 'Draf'
                                      : 'Ditugaskan'}
                                </Badge>
                                {!isLocked && (
                                  <button
                                    type="button"
                                    onClick={() => setDeleteAssignTarget(assign)}
                                    className="p-1 rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors"
                                    title="Cabut Penugasan Juri"
                                    aria-label="Cabut Penugasan Juri"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* DRAWER PENUGASAN JURI */}
      <Drawer
        isOpen={Boolean(assignDrawerSub)}
        onClose={() => setAssignDrawerSub(null)}
        size="md"
      >
        <DrawerHeader>
          <DrawerTitle>Tugaskan Dewan Juri</DrawerTitle>
          <DrawerDescription>
            Pilih akun juri yang akan menilai karya &quot;
            {assignDrawerSub?.original_filename ||
              (assignDrawerSub?.link_url ? 'Tautan Figma' : 'karya')}
            &quot; ({assignDrawerSub?.competition_name}).
          </DrawerDescription>
        </DrawerHeader>

        <DrawerContent className="p-5 sm:p-6 overflow-y-auto space-y-4">
          {drawerError && (
            <Alert variant="destructive" onClose={() => setDrawerError(null)}>
              <AlertTitle>Gagal Menugaskan Juri</AlertTitle>
              <AlertDescription>{drawerError}</AlertDescription>
            </Alert>
          )}

          {eligibleJudges.length === 0 ? (
            <Alert variant="warning">
              <AlertDescription>
                Belum ada pengguna berstatus <strong>Juri</strong> untuk cabang lomba ini. Tambahkan peran Juri di menu Manajemen Pengguna terlebih dahulu.
              </AlertDescription>
            </Alert>
          ) : (
            <div>
              <label className="block text-xs font-medium text-foreground mb-1.5">
                Pilih Dewan Juri <span className="text-destructive">*</span>
              </label>
              <select
                required
                value={selectedJudgeId}
                onChange={(e) => setSelectedJudgeId(e.target.value)}
                className="w-full bg-card border border-border rounded-xl px-3 h-10 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              >
                <option value="">Pilih Juri...</option>
                {eligibleJudges.map((j) => {
                  const alreadyAssigned = assignDrawerSub?.assignments.some(
                    (a) => a.judge_id === j.id
                  );
                  return (
                    <option key={j.id} value={j.id} disabled={alreadyAssigned}>
                      {j.full_name} ({j.email})
                      {j.institution ? ` — ${j.institution}` : ''}
                      {alreadyAssigned ? ' [Sudah Ditugaskan]' : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          )}
        </DrawerContent>

        <DrawerFooter className="flex items-center justify-end gap-2 border-t border-border p-4 bg-card">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setAssignDrawerSub(null)}
            disabled={assigning}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="primary"
            size="sm"
            isLoading={assigning}
            disabled={!selectedJudgeId || eligibleJudges.length === 0}
            onClick={handleAssignSubmit}
          >
            Tugaskan Sekarang
          </Button>
        </DrawerFooter>
      </Drawer>

      {/* DIALOG KONFIRMASI CABUT PENUGASAN */}
      <ConfirmDialog
        isOpen={Boolean(deleteAssignTarget)}
        onClose={() => setDeleteAssignTarget(null)}
        onConfirm={handleDeleteAssignConfirm}
        title="Cabut Penugasan Juri?"
        description={`Yakin ingin mencabut akses penilaian untuk juri "${deleteAssignTarget?.judge_name}"? Skor yang mungkin sudah diinput oleh juri ini pada penugasan tersebut akan ikut terhapus.`}
        confirmText="Ya, Cabut"
        cancelText="Batal"
        isLoading={removingAssign}
        variant="destructive"
      />

      {/* DIALOG KONFIRMASI KUNCI NILAI TAHAP */}
      <ConfirmDialog
        isOpen={Boolean(lockStageTarget)}
        onClose={() => setLockStageTarget(null)}
        onConfirm={handleToggleLockStageConfirm}
        title={lockStageTarget?.lock ? 'Kunci Nilai Tahap Ini?' : 'Buka Kunci Nilai Tahap Ini?'}
        description={
          lockStageTarget?.lock
            ? `Mengunci tahap "${lockStageTarget.name}" (${lockStageTarget.competitionName}) akan mencegah juri mengubah skor atau mengirim penilaian baru.`
            : `Membuka kunci tahap "${lockStageTarget?.name}" (${lockStageTarget?.competitionName}) mengizinkan juri memperbarui nilai kembali.`
        }
        confirmText={lockStageTarget?.lock ? 'Ya, Kunci Nilai' : 'Ya, Buka Kunci'}
        cancelText="Batal"
        isLoading={lockingStage}
        variant="primary"
      />

      {/* DIALOG KONFIRMASI RILIS HASIL TAHAP */}
      <ConfirmDialog
        isOpen={Boolean(publishStageTarget)}
        onClose={() => setPublishStageTarget(null)}
        onConfirm={handleTogglePublishStageConfirm}
        title={publishStageTarget?.publish ? 'Rilis Hasil Resmi Tahap Ini?' : 'Tarik Rilis Hasil Tahap Ini?'}
        description={
          publishStageTarget?.publish
            ? `Hasil akhir & peringkat tahap "${publishStageTarget.name}" (${publishStageTarget.competitionName}) akan langsung ditampilkan ke peserta dan halaman Leaderboard publik.`
            : `Hasil tahap "${publishStageTarget?.name}" (${publishStageTarget?.competitionName}) akan disembunyikan kembali dari halaman peserta dan Leaderboard publik.`
        }
        confirmText={publishStageTarget?.publish ? 'Ya, Rilis Sekarang' : 'Ya, Tarik Rilis'}
        cancelText="Batal"
        isLoading={publishingStage}
        variant="primary"
      />
    </div>
  );
}
