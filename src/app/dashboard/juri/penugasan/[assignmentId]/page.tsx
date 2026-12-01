import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { EmptyState } from '@/components/dashboard/EmptyState';
import { AssignedWorkDetail } from '@/features/users/AssignedWorkDetail';
import { getJudgeWorkspace } from '@/features/judging/queries';

export const instant = false;

export default async function JuriAssignmentDetailPage({
  params,
}: PageProps<'/dashboard/juri/penugasan/[assignmentId]'>) {
  const { assignmentId } = await params;
  const work = await getJudgeWorkspace(assignmentId);

  return (
    <DashboardLayout
      title="Detail & Penilaian Karya"
      subtitle="Informasi identitas peserta dan dokumen pribadi tidak tersedia pada tampilan juri."
    >
      {work ? (
        <AssignedWorkDetail work={work} />
      ) : (
        <EmptyState
          title="Penugasan tidak ditemukan"
          description="Karya ini tidak ada dalam daftar tugas akun juri kamu."
        />
      )}
    </DashboardLayout>
  );
}
