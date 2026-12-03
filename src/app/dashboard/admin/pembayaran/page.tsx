import React from 'react';
import { connection } from 'next/server';
import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { getAllPaymentsForAdmin } from '@/features/registrations/queries';
import { AdminPembayaranTable } from '@/features/registrations/components/AdminPembayaranTable';

export const instant = false;

export default async function AdminPembayaranPage() {
  await connection();
  const initialPayments = await getAllPaymentsForAdmin();

  return (
    <DashboardLayout
      title="Verifikasi Pembayaran"
      subtitle="Periksa keabsahan transfer dana, resi QRIS, dan kelola status pembayaran pendaftaran peserta."
    >
      <AdminPembayaranTable initialPayments={initialPayments} />
    </DashboardLayout>
  );
}
