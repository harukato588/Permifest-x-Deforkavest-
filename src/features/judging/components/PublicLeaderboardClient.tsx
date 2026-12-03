'use client';

import React, { useState } from 'react';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { CheckCircle, Trophy } from '@phosphor-icons/react';
import type { PublishedLeaderboardData } from '@/features/judging/queries';

interface Props {
  data: PublishedLeaderboardData;
}

function getRankBadge(rank: number) {
  switch (rank) {
    case 1:
      return (
        <div className="w-9 h-9 rounded-full bg-amber-500/20 border border-amber-500/50 flex items-center justify-center text-amber-300 font-bold font-mono text-sm">
          1
        </div>
      );
    case 2:
      return (
        <div className="w-9 h-9 rounded-full bg-slate-400/20 border border-slate-400/50 flex items-center justify-center text-slate-300 font-bold font-mono text-sm">
          2
        </div>
      );
    case 3:
      return (
        <div className="w-9 h-9 rounded-full bg-amber-700/20 border border-amber-700/50 flex items-center justify-center text-amber-500 font-bold font-mono text-sm">
          3
        </div>
      );
    default:
      return (
        <div className="w-9 h-9 rounded-full bg-muted border border-border flex items-center justify-center text-muted-foreground font-bold font-mono text-xs">
          #{rank}
        </div>
      );
  }
}

export function PublicLeaderboardClient({ data }: Props) {
  const [activeCompId, setActiveCompId] = useState<string>('all');

  const filtered =
    activeCompId === 'all'
      ? data.entries
      : data.entries.filter((e) => e.competition_id === activeCompId);

  return (
    <>
      <section className="py-12 md:pt-28 bg-[#0B0720] border-b border-[#2E2266]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <Badge variant="primary" className="mb-3">
            KLASEMEN RESMI
          </Badge>
          <h1 className="text-3xl sm:text-4xl font-extrabold font-[family-name:var(--font-bricolage)] text-[#F5F2FF]">
            Leaderboard &amp; Hasil Lomba
          </h1>
          <p className="text-sm text-[#A99FD1] max-w-xl mx-auto mt-2">
            Klasemen resmi setelah penilaian dewan juri dikunci dan dirilis oleh panitia Permifest x Deforkafest.
          </p>

          {/* Competition Filter Tabs */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setActiveCompId('all')}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                activeCompId === 'all'
                  ? 'bg-[#9B6BF2] text-[#0B0720]'
                  : 'bg-[#140D33] border border-[#2E2266] text-[#A99FD1] hover:text-[#F5F2FF]'
              }`}
            >
              Semua Cabang
            </button>
            {data.competitions.map((c) => (
              <button
                type="button"
                key={c.id}
                onClick={() => setActiveCompId(c.id)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  activeCompId === c.id
                    ? 'bg-[#9B6BF2] text-[#0B0720]'
                    : 'bg-[#140D33] border border-[#2E2266] text-[#A99FD1] hover:text-[#F5F2FF]'
                }`}
              >
                {c.name}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="py-12 max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 flex-1 w-full">
        <Card className="overflow-hidden border-[#2E2266] bg-[#140D33]">
          <div className="p-4 border-b border-[#2E2266] flex items-center justify-between text-xs text-[#A99FD1]">
            <span className="font-semibold">Daftar Peringkat Resmi</span>
            <div className="flex items-center gap-1.5 text-[#C4F15A]">
              <CheckCircle size={14} weight="bold" />
              <span>Nilai Final Terverifikasi</span>
            </div>
          </div>

          <div className="divide-y divide-[#2E2266]/70">
            {filtered.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Trophy size={32} className="mx-auto text-[#9B6BF2]/70" weight="duotone" />
                <p className="text-sm font-semibold text-[#F5F2FF]">
                  Hasil kompetisi resmi belum dirilis oleh panitia.
                </p>
                <p className="text-xs text-[#A99FD1]">
                  Klasemen akan otomatis tampil di halaman ini begitu penilaian juri selesai dikunci dan dirilis.
                </p>
              </div>
            ) : (
              filtered.map((item) => (
                <div
                  key={`${item.stage_id}:${item.registration_id}`}
                  className="p-4 sm:p-5 flex items-center justify-between gap-4 hover:bg-[#1E134D]/40 transition-colors"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    {getRankBadge(item.rank)}
                    <div className="min-w-0">
                      <h4 className="text-sm font-bold text-[#F5F2FF] truncate">
                        {item.participant_name}
                      </h4>
                      <div className="text-xs text-[#A99FD1] flex flex-wrap items-center gap-2 mt-0.5">
                        <span>{item.institution}</span>
                        <span>•</span>
                        <span className="text-[#6CC4FF] font-medium">{item.competition_name}</span>
                        <span>•</span>
                        <span>{item.stage_name}</span>
                      </div>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-[11px] text-[#A99FD1]">Nilai Akhir</div>
                    <div className="text-base font-bold font-mono text-[#FFE359] tabular-nums">
                      {item.final_score} / 100
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </section>
    </>
  );
}
