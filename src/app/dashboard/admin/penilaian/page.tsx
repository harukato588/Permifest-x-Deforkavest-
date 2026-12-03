import React, { Suspense } from 'react';
import { connection } from 'next/server';
import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { getAdminJudgingData } from '@/features/judging/queries';
import { AdminPenilaianClient } from '@/features/judging/components/AdminPenilaianClient';

export const instant = false;

export default async function AdminPenilaianPage() {
  await connection();
  const initialData = await getAdminJudgingData();

  return (
    <DashboardLayout
      title="Penilaian Karya, Penugasan Juri & Kunci Nilai"
      subtitle="Distribusikan karya ke dewan juri, pantau progres penilaian rubrik, dan sahkan skor akhir perlombaan."
    >
      <Suspense fallback={<div className="p-8 text-center text-xs text-muted-foreground">Memuat matriks penilaian...</div>}>
        <AdminPenilaianClient initialData={initialData} />
      </Suspense>
    </DashboardLayout>
  );
}
