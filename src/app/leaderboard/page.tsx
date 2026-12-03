import React from 'react';
import { Navbar } from '@/components/layout/navbar';
import { Footer } from '@/components/layout/footer';
import { getPublishedLeaderboardData } from '@/features/judging/queries';
import { PublicLeaderboardClient } from '@/features/judging/components/PublicLeaderboardClient';

export const instant = false;

export default async function LeaderboardPage() {
  const data = await getPublishedLeaderboardData();

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0720] text-[#F5F2FF]">
      <Navbar />
      <PublicLeaderboardClient data={data} />
      <Footer />
    </div>
  );
}
