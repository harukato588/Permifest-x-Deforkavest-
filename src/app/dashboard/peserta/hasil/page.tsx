import React from 'react';
import Link from 'next/link';
import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getMyPublishedResults } from '@/features/judging/queries';
import { formatDateShort } from '@/lib/utils';
import {
  Trophy,
  Medal,
  Megaphone,
  ArrowRight,
  Sparkle,
  SealCheck,
} from '@phosphor-icons/react/dist/ssr';

export const instant = false;

export default async function PesertaHasilPage() {
  const { myResults, announcements } = await getMyPublishedResults();

  return (
    <DashboardLayout
      title="Hasil Akhir & Pengumuman"
      subtitle="Pantau status kelulusan dan klasemen akhir resmi perlombaan yang telah dirilis panitia."
    >
      <div className="space-y-6">
        {/* Banner Klasemen Resmi */}
        <div className="p-6 rounded-2xl bg-muted/40 border border-border flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="p-3.5 rounded-2xl bg-primary/10 border border-primary/20 text-primary shrink-0">
              <Trophy size={32} weight="duotone" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base font-bold text-foreground font-[family-name:var(--font-bricolage)]">
                  Klasemen &amp; Surat Keputusan Juara
                </h3>
                <Badge variant="gold">RESMI</Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-1 max-w-xl leading-relaxed">
                Seluruh nilai akhir yang ditampilkan telah melalui proses penilaian dewan juri, penguncian skor, dan verifikasi panitia pelaksana.
              </p>
            </div>
          </div>

          <Link href="/leaderboard" className="shrink-0">
            <Button variant="primary" size="sm" rightIcon={<ArrowRight size={14} weight="bold" />}>
              Buka Leaderboard Publik
            </Button>
          </Link>
        </div>

        {/* Status Hasil Peserta */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Medal size={20} className="text-amber-500" weight="fill" />
              Status Capaian &amp; Peringkat Anda
            </CardTitle>
          </CardHeader>
          <CardContent>
            {myResults.length === 0 ? (
              <div className="text-center py-8 space-y-2">
                <Sparkle size={28} className="text-muted-foreground mx-auto" />
                <p className="text-sm font-medium text-foreground">
                  Hasil resmi kompetisi belum dirilis untuk pendaftaran Anda.
                </p>
                <p className="text-xs text-muted-foreground max-w-md mx-auto">
                  Apabila masa penilaian dewan juri telah selesai dan panitia merilis hasil resmi, peringkat akhir Anda akan langsung tampil di sini.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border">
                {myResults.map((res) => (
                  <div
                    key={`${res.stage_id}:${res.registration_id}`}
                    className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <Badge variant="primary">{res.competition_name}</Badge>
                        <Badge variant="neutral" size="sm">
                          {res.stage_name}
                        </Badge>
                        <span className="text-xs font-mono font-bold text-amber-500 flex items-center gap-1">
                          <SealCheck size={14} weight="fill" /> Peringkat #{res.rank}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-foreground">
                        {res.participant_name} ({res.institution})
                      </h4>
                    </div>
                    <div className="text-left sm:text-right">
                      <span className="text-[11px] text-muted-foreground block">Nilai Akhir</span>
                      <span className="text-lg font-bold font-mono text-primary tabular-nums">
                        {res.final_score} / 100
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Pengumuman & Siaran Resmi */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Megaphone size={20} className="text-primary" weight="duotone" />
              Pengumuman &amp; Warta Lomba
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {announcements.length === 0 ? (
              <p className="text-xs text-muted-foreground">Belum ada pengumuman terbaru.</p>
            ) : (
              announcements.map((ann) => (
                <div
                  key={ann.id}
                  className="p-4 rounded-xl bg-muted/40 border border-border space-y-1.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="font-bold text-foreground text-sm">{ann.title}</h4>
                    <span className="text-muted-foreground font-mono text-[10px]">
                      {formatDateShort(ann.published_at)}
                    </span>
                  </div>
                  <p className="text-muted-foreground leading-relaxed whitespace-pre-line">
                    {ann.body}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </DashboardLayout>
  );
}
