'use client';

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Sidebar } from './sidebar';
import { List, Sun, Moon, CaretRight, House, User, SignOut } from '@phosphor-icons/react';
import { useAppStore } from '@/lib/store';

const ROUTE_SEGMENT_LABELS: Record<string, string> = {
  dashboard: 'Dashboard',
  admin: 'Admin Panel',
  peserta: 'Peserta',
  juri: 'Dewan Juri',
  overview: 'Overview',
  kompetisi: 'Kompetisi',
  rubrik: 'Rubrik Penilaian',
  pembayaran: 'Verifikasi Pembayaran',
  submission: 'Submission Karya',
  penilaian: 'Penilaian & Juri',
  hasil: 'Hasil E-Sport',
  timeline: 'Timeline & Kalender',
  pengumuman: 'Pengumuman Resmi',
  mitra: 'Mitra & Sponsor',
  pengguna: 'Manajemen Pengguna',
  'koreksi-darurat': 'Koreksi Darurat',
  'audit-log': 'Audit Trail',
  pengaturan: 'Pengaturan Sistem',
  profil: 'Profil Saya',
  riwayat: 'Riwayat Penilaian',
  penugasan: 'Penugasan Karya',
};

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

interface DashboardLayoutProps {
  children: React.ReactNode;
  title?: string;
  subtitle?: string;
  actions?: React.ReactNode;
  breadcrumbs?: BreadcrumbItem[];
}

export function DashboardLayout({
  children,
  title,
  subtitle,
  actions,
  breadcrumbs,
}: DashboardLayoutProps) {
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window !== 'undefined') {
      return (localStorage.getItem('permifest_admin_theme') as 'dark' | 'light' | null) || 'dark';
    }
    return 'dark';
  });
  const pathname = usePathname();
  const router = useRouter();
  const { currentUser, logout } = useAppStore();

  // Sinkronisasi kelas DOM tema tanpa memicu re-render
  useEffect(() => {
    if (theme === 'light') {
      document.documentElement.classList.remove('dark');
    } else {
      document.documentElement.classList.add('dark');
    }
  }, [theme]);

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    localStorage.setItem('permifest_admin_theme', nextTheme);

    if (nextTheme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  const handleLogout = async () => {
    await logout();
    router.push('/login');
  };

  // Tentukan path profil berdasarkan role pengguna
  const profileHref = useMemo(() => {
    if (currentUser.role === 'peserta') return '/dashboard/peserta/profil';
    if (currentUser.role === 'juri') return '/dashboard/juri/profil';
    return '/dashboard/admin/profil';
  }, [currentUser.role]);

  // Base Dashboard Href
  const baseDashboardHref = useMemo(() => {
    if (currentUser.role === 'peserta') return '/dashboard/peserta';
    if (currentUser.role === 'juri') return '/dashboard/juri';
    return '/dashboard/admin';
  }, [currentUser.role]);

  // Generate Otomatis Breadcrumbs jika tidak dioper manual
  const resolvedBreadcrumbs = useMemo<BreadcrumbItem[]>(() => {
    if (breadcrumbs && breadcrumbs.length > 0) {
      return breadcrumbs;
    }

    if (!pathname) return [];

    const segments = pathname.split('/').filter(Boolean);
    if (segments.length <= 1) return [];

    const items: BreadcrumbItem[] = [];
    let accumulatedPath = '';

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      accumulatedPath += `/${seg}`;

      // Lewati segmen pertama 'dashboard' karena sudah diwakili oleh icon Home
      if (i === 0 && seg === 'dashboard') continue;

      const isLast = i === segments.length - 1;
      const label = ROUTE_SEGMENT_LABELS[seg] || seg.replace(/-/g, ' ');

      items.push({
        label: label.charAt(0).toUpperCase() + label.slice(1),
        href: isLast ? undefined : accumulatedPath,
      });
    }

    return items;
  }, [breadcrumbs, pathname]);

  return (
    <div className="flex h-screen bg-background text-foreground overflow-hidden transition-colors duration-200">
      {/* Desktop Sidebar */}
      <div className="hidden lg:block shrink-0">
        <Sidebar />
      </div>

      {/* Mobile Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <div className="relative flex-1 flex flex-col max-w-xs w-full bg-card">
            <Sidebar onCloseMobile={() => setMobileSidebarOpen(false)} />
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Header Bar (Ramping & Bersih) */}
        <header className="h-14 border-b border-border bg-card/95 px-4 sm:px-6 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="lg:hidden p-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-muted min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors shrink-0"
              aria-label="Buka Menu Samping"
            >
              <List size={20} weight="bold" />
            </button>
            
            {/* Breadcrumbs Navigation di Navbar */}
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium overflow-hidden">
              <Link href={baseDashboardHref} className="hover:text-foreground transition-colors flex items-center gap-1 shrink-0" title="Ke Dashboard Utama">
                <House size={13} weight="fill" />
                <span className="hidden sm:inline">Home</span>
              </Link>
              {resolvedBreadcrumbs.map((crumb, idx) => (
                <React.Fragment key={idx}>
                  <CaretRight size={11} className="text-muted-foreground/60 shrink-0" />
                  {crumb.href ? (
                    <Link href={crumb.href} className="hover:text-foreground transition-colors truncate max-w-[120px] sm:max-w-[200px]">
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className="text-foreground font-semibold truncate max-w-[150px] sm:max-w-[240px]">
                      {crumb.label}
                    </span>
                  )}
                </React.Fragment>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Tombol Toggle Tema Dark / Light */}
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center justify-center w-9 h-9 rounded-xl border border-border bg-muted/60 hover:bg-muted text-foreground transition-all text-xs font-semibold focus-visible:ring-2 focus-visible:ring-ring"
              aria-label={`Ganti ke mode ${theme === 'dark' ? 'terang' : 'gelap'}`}
              title={`Mode saat ini: ${theme === 'dark' ? 'Gelap' : 'Terang'}. Klik untuk ganti.`}
            >
              {theme === 'dark' ? (
                <Sun size={17} weight="bold" className="text-brand-gold" />
              ) : (
                <Moon size={17} weight="bold" className="text-primary" />
              )}
            </button>

            {/* User Profile & Role Indicator */}
            <Link
              href={profileHref}
              className="flex items-center gap-2 pl-3 border-l border-border hover:opacity-85 transition-opacity"
              title="Buka Pengaturan Profil Saya"
            >
              <div className="w-8 h-8 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center justify-center font-bold text-xs shrink-0">
                {currentUser.full_name?.charAt(0) || <User size={14} />}
              </div>
            </Link>

            {/* Tombol Logout Cepat di Header */}
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center w-8 h-8 rounded-xl border border-border bg-muted/40 hover:bg-rose-500/15 hover:text-rose-400 text-muted-foreground transition-all text-xs font-semibold"
              title="Keluar dari akun (Logout)"
            >
              <SignOut size={15} weight="bold" />
            </button>
          </div>
        </header>

        {/* Page Content dengan Slot Page Header yang Lega */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8 bg-background">
          <div className="max-w-7xl mx-auto space-y-6">
            
            {/* Page Header di Dalam Slot Page */}
            {(title || actions) && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-border">
                <div className="space-y-1">
                  {title && (
                    <h1 className="text-xl sm:text-2xl font-bold font-[family-name:var(--font-bricolage)] text-foreground tracking-tight">
                      {title}
                    </h1>
                  )}
                  {subtitle && (
                    <p className="text-xs sm:text-sm text-muted-foreground leading-relaxed max-w-2xl">
                      {subtitle}
                    </p>
                  )}
                </div>
                {actions && (
                  <div className="flex items-center gap-2 flex-wrap shrink-0">
                    {actions}
                  </div>
                )}
              </div>
            )}

            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
