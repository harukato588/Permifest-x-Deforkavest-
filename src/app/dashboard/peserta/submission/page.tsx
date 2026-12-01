import React from 'react';
import { connection } from 'next/server';
import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { getMyRegistrations } from '@/features/registrations/queries';
import { getMySubmissionsQuery } from '@/features/submissions/queries';
import { PesertaSubmissionClient } from '@/features/submissions/components/PesertaSubmissionClient';

export const instant = false;

export default async function PesertaSubmissionPage() {
  await connection();
  const [registrations, submissions] = await Promise.all([
    getMyRegistrations(),
    getMySubmissionsQuery(),
  ]);

  return (
    <DashboardLayout
      title="Pengumpulan Karya (Submission)"
      subtitle="Kumpulkan dokumen proposal, berkas karya, atau tautan Figma sesuai ketentuan cabang lomba."
    >
      <PesertaSubmissionClient
        initialRegistrations={registrations}
        initialSubmissions={submissions}
      />
    </DashboardLayout>
  );
}
