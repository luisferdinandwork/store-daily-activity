'use client';
// components/audit/layout/AuditSidebar.tsx
//
// Collapsible sidebar for the Audit panel.
// Mirrors the structure of FinanceSidebar, amber-accented:
//
//   Overview
//     Dashboard         /audit
//
//   Pemeriksaan Kas
//     Cek Modal         /audit/cek-modal       (cashier float count)
//     Cek Petty Cash    /audit/cek-petty-cash  (requests Finance has not covered + petty cash count)
//     Berita Acara      /audit/berita-acara    (the printable Berita Acara Pemeriksaan Kas)
//
//   Cek Bin & Stock Opname
//     Progres Cek Bin   /audit/bin-progress     (the monthly bin round: every bin checked once a month, right / wrong;
//                                               a store opens to its bins or day by day, a bin to BC's check result)
//     Stock Opname      /audit/stock-opname     (the audit's count of one store-day, pre-filled from BC)
//     Berita Acara SO   /audit/berita-acara-so  (BA Stock Opname + Surat Pernyataan, printable)
//
//   Issues
//     Issues            /audit/issues        (issues routed to Audit role)

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { signOutAndForgetDevice } from '@/lib/client/sign-out';
import {
  AlertTriangle,
  Banknote,
  ChevronRight,
  ClipboardCheck,
  FileText,
  KeyRound,
  ListChecks,
  LayoutDashboard,
  LogOut,
  Wallet,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import EmployeeLogoMark from '@/components/employee/EmployeeLogoMark';
import UserAvatar from '@/components/shared/UserAvatar';

// ─── Nav definition ───────────────────────────────────────────────────────────

type NavItem = {
  href: string;
  label: string;
  icon: React.ElementType;
  exact?: boolean;
};

type NavSection = {
  section: string;
  items: NavItem[];
};

const NAV: NavSection[] = [
  {
    section: 'Overview',
    items: [
      { href: '/audit', label: 'Dashboard', icon: LayoutDashboard, exact: true },
    ],
  },
  {
    section: 'Pemeriksaan Kas',
    items: [
      { href: '/audit/cek-modal', label: 'Cek Modal', icon: Banknote },
      { href: '/audit/cek-petty-cash', label: 'Cek Petty Cash', icon: Wallet },
      { href: '/audit/berita-acara', label: 'Berita Acara', icon: FileText },
    ],
  },
  {
    section: 'Cek Bin & Stock Opname',
    items: [
      { href: '/audit/bin-progress', label: 'Progres Cek Bin', icon: ListChecks },
      { href: '/audit/stock-opname', label: 'Stock Opname', icon: ClipboardCheck },
      { href: '/audit/berita-acara-so', label: 'Berita Acara SO', icon: FileText },
    ],
  },
  {
    section: 'Issues',
    items: [
      { href: '/audit/issues', label: 'Issues', icon: AlertTriangle },
    ],
  },
  {
    section: 'Akun',
    items: [
      { href: '/audit/settings', label: 'Profil & Keamanan', icon: KeyRound },
    ],
  },
];

// ─── Props ────────────────────────────────────────────────────────────────────

interface Props {
  collapsed?: boolean;
  userName?: string;
}

// ─── Tooltip helper ───────────────────────────────────────────────────────────

function NavTooltip({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="right" className="text-xs font-semibold">
        {label}
      </TooltipContent>
    </Tooltip>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function AuditSidebar({ collapsed = false, userName = 'Audit' }: Props) {
  const pathname = usePathname();
  const { data: session } = useSession();

  // Whole path segments only: /audit/berita-acara must not light up on /audit/berita-acara-so.
  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);

  const displayName = session?.user?.name ?? userName;
  const initial     = displayName.charAt(0).toUpperCase();

  return (
    <TooltipProvider delayDuration={120}>
      <aside
        className={cn(
          'flex h-screen flex-col border-r border-border bg-card transition-all duration-200 ease-in-out overflow-hidden',
          collapsed ? 'w-16' : 'w-64',
        )}
      >
        {/* ── Brand ── */}
        <div className="flex items-center gap-2 px-3 py-5 min-w-0">
          {collapsed ? (
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-600">
              <span className="text-xs font-bold text-white">AU</span>
            </div>
          ) : (
            <EmployeeLogoMark variant="color" className="w-32 shrink-0" />
          )}
          {!collapsed && (
            <div className="min-w-0 overflow-hidden">
              <p className="truncate text-xs font-semibold text-foreground">Audit Panel</p>
              <p className="truncate text-[10px] text-muted-foreground">{displayName}</p>
            </div>
          )}
        </div>

        {/* ── Nav ── */}
        <nav className="flex-1 space-y-5 overflow-x-hidden overflow-y-auto px-2 py-4">
          {NAV.map(({ section, items }) => (
            <div key={section}>
              {!collapsed && (
                <p className="mb-1.5 px-2 text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                  {section}
                </p>
              )}
              <ul className="space-y-0.5">
                {items.map(({ href, label, icon: Icon, exact }) => {
                  const active = isActive(href, exact);
                  const linkCls = cn(
                    'flex items-center rounded-md px-2.5 py-2 text-sm font-medium transition-colors',
                    collapsed ? 'justify-center' : 'gap-2.5',
                    active
                      ? 'bg-amber-600/10 text-amber-700'
                      : 'text-muted-foreground hover:bg-secondary hover:text-foreground',
                  );

                  return (
                    <li key={href}>
                      {collapsed ? (
                        <NavTooltip label={label}>
                          <Link href={href} className={linkCls}>
                            <Icon className="h-4 w-4 shrink-0" />
                          </Link>
                        </NavTooltip>
                      ) : (
                        <Link href={href} className={linkCls}>
                          <Icon className="h-4 w-4 shrink-0" />
                          <span className="flex-1">{label}</span>
                          {active && <ChevronRight className="h-3 w-3 opacity-60" />}
                        </Link>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        {/* ── Footer ── */}
        <div className="border-t border-border px-2 py-3">
          <div className={cn('flex items-center rounded-md px-2 py-2', collapsed ? 'justify-center' : 'gap-2.5')}>
            {collapsed ? (
              <NavTooltip label={`${displayName} · Logout`}>
                <button
                  onClick={() => void signOutAndForgetDevice({ callbackUrl: '/login' })}
                  className="flex h-7 w-7 items-center justify-center rounded-full bg-amber-50 text-xs font-semibold text-amber-700 hover:bg-red-50 hover:text-red-600 transition-colors"
                >
                  {initial}
                </button>
              </NavTooltip>
            ) : (
              <>
                <UserAvatar
                  src={session?.user?.image}
                  name={displayName}
                  className="h-7 w-7 shrink-0"
                  fallbackClassName="bg-amber-50 text-xs text-amber-700"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-foreground">{displayName}</p>
                  <p className="truncate text-[10px] text-muted-foreground">
                    {session?.user && 'nik' in session.user && (session.user as { nik?: string }).nik
                      ? `NIK ${(session.user as { nik: string }).nik}`
                      : 'Audit'}
                  </p>
                </div>
                <button
                  onClick={() => void signOutAndForgetDevice({ callbackUrl: '/login' })}
                  className="rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  title="Log out"
                >
                  <LogOut className="h-4 w-4" />
                </button>
              </>
            )}
          </div>
        </div>
      </aside>
    </TooltipProvider>
  );
}
