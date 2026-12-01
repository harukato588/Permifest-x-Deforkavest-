import { DashboardLayout } from '@/components/layout/dashboard-layout';
import { Card } from '@/components/ui/card';

export default function PesertaLoading() {
  return (
    <DashboardLayout
      title="Memuat halaman..."
      subtitle="Mengambil data pendaftaran dan status terkini kamu."
    >
      <div aria-busy="true" className="space-y-4">
        <p role="status" className="text-xs font-mono text-muted-foreground">
          Memuat data dari server...
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((item) => (
            <Card key={item} className="h-24 bg-muted/40 animate-pulse" />
          ))}
        </div>
        <Card className="h-44 bg-muted/40 animate-pulse" />
      </div>
    </DashboardLayout>
  );
}
