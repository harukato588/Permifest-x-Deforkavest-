import React, { Suspense } from 'react';
import { Navbar } from '@/components/layout/navbar';
import { Footer } from '@/components/layout/footer';
import { HeroSection } from '@/components/landing/HeroSection';
import { CountdownTimer } from '@/components/landing/CountdownTimer';
import { PartnersSection } from '@/components/landing/PartnersSection';
import { CompetitionsSection } from '@/components/landing/CompetitionsSection';
import { TimelineSection } from '@/components/landing/TimelineSection';
// import { EventsSection } from '@/components/landing/EventsSection';
import { LeaderboardTeaser } from '@/components/landing/LeaderboardTeaser';
import { HowToRegisterSection } from '@/components/landing/HowToRegisterSection';
import { FaqSection } from '@/components/landing/FaqSection';
import { CtaClosingSection } from '@/components/landing/CtaClosingSection';
import { StickyBottomBar } from '@/components/landing/StickyBottomBar';
import { unstable_cache } from 'next/cache';
import { createAdminClient } from '@/lib/supabase/admin';
import { Competition } from '@/lib/types';

const getCachedCompetitions = unstable_cache(
  async (): Promise<Competition[]> => {
    try {
      const admin = createAdminClient();
      const { data, error } = await admin
        .from('competitions')
        .select('*, stages(*)')
        .eq('is_published', true)
        .order('created_at', { ascending: true });

      if (error || !data) return [];
      return data.map((row) => {
        const r = row as Record<string, unknown>;
        const slug = String(r.slug ?? '');
        const rawSub = (r.submission_config && typeof r.submission_config === 'object'
          ? r.submission_config
          : {}) as Record<string, unknown>;
        const rawStages = Array.isArray(r.stages) ? (r.stages as Array<Record<string, unknown>>) : [];
        return {
          id: String(r.id ?? ''),
          slug,
          name: String(r.name ?? ''),
          type: r.kind === 'esport' ? 'non_academic' : 'academic',
          category: slug.includes('uiux') ? 'uiux' : slug.includes('it-system') ? 'it_system_arch' : 'esai',
          participation_type: r.participation === 'team' ? 'team' : 'individual',
          min_team_size: Number(r.team_min ?? 1),
          max_team_size: Number(r.team_max ?? 1),
          description: String(r.description ?? ''),
          theme: 'Securing the Digital Frontier: Innovation & Resilience',
          registration_fee: Number(r.fee_idr ?? 0),
          quota: r.quota != null ? Number(r.quota) : undefined,
          registered_count: 0,
          requires_identity_verification: Boolean(r.requires_identity ?? true),
          registration_open_at: String(r.registration_opens_at ?? ''),
          registration_close_at: String(r.registration_closes_at ?? ''),
          is_published: Boolean(r.is_published ?? true),
          form_fields: Array.isArray(r.form_fields) ? (r.form_fields as Competition['form_fields']) : [],
          submission_config: {
            allowedTypes: Array.isArray(rawSub.accepts) ? (rawSub.accepts as string[]) : [],
            maxSizeBytes: typeof rawSub.max_mb === 'number' ? rawSub.max_mb * 1024 * 1024 : undefined,
          },
          stages: rawStages.map((s, idx) => ({
            id: String(s.id ?? ''),
            competition_id: String(s.competition_id ?? r.id ?? ''),
            name: String(s.name ?? ''),
            slug: String(s.key ?? ''),
            stage_order: Number(s.position ?? idx + 1),
            submission_open_at: String(s.starts_at ?? ''),
            submission_close_at: String(s.submission_deadline ?? s.ends_at ?? ''),
            is_active: true,
          })),
        };
      });
    } catch {
      return [];
    }
  },
  ['home-competitions'],
  { revalidate: 60, tags: ['competitions'] }
);

async function CompetitionsDataSection() {
  const competitions = await getCachedCompetitions();
  return <CompetitionsSection id="lomba" initialCompetitions={competitions} />;
}

export default function HomePage() {
  return (
    <div className="min-h-screen flex flex-col bg-[#0B0720] text-[#F5F2FF]">
      {/* ── Header / Navbar ── */}
      <Navbar />

      {/* ── Main Landing Content ── */}
      <main id="main-content" className="flex-1">
        <HeroSection />
        <CountdownTimer />
        <PartnersSection />
        <Suspense fallback={<CompetitionsSection id="lomba" initialCompetitions={[]} />}>
          <CompetitionsDataSection />
        </Suspense>
        <TimelineSection id="jadwal" />
        {/* <EventsSection id="agenda" /> */}
        <LeaderboardTeaser />
        <HowToRegisterSection id="daftar" />
        <FaqSection id="faq" />
        <CtaClosingSection />
      </main>

      {/* ── Footer ── */}
      <Footer />

      {/* ── Mobile Sticky Bottom Bar ── */}
      <StickyBottomBar />
    </div>
  );
}
