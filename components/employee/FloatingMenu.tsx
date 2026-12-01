// components/employee/FloatingMenu.tsx
'use client';

import { useState, useRef, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import Link from 'next/link';
import {
  Menu,
  X,
  BookOpen,
  UserCircle,
  ChevronRight,
  DollarSign,
  LayoutDashboard,
  CalendarDays,
  ClipboardCheck,
  PackageSearch,
  ReceiptText,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { EMPLOYEE_VIEW_COOKIE } from '@/lib/pic-view';
import { isTaskDetailPath } from './EmployeeHeader';

// ─── Menu Configuration ──────────────────────────────────────────────────────
//
// Grouped by topic (2026-12-01, by request). Add a page by adding an item to its
// group. Notifications is not in the menu — the bell in the app bar opens them.
// Transfer Orders is a main-nav tab (EmployeeMobileNav).

interface MenuItem {
  label: string;
  href: string;
  icon: React.ElementType;
  color?: string; // Tailwind text color class
  /**
   * PIC Dashboard: PIC 1 / PIC 2 only, and a button rather than a link — it
   * clears the forced-employee-view cookie before going to /pic.
   */
  pic?: true;
}

interface MenuGroup {
  /** Group title for PIC 1 / PIC 2 … */
  title: string;
  /** … and for other staff, when it differs (the PIC group only holds Schedule for them). */
  staffTitle?: string;
  items: MenuItem[];
}

const MORE_MENU_GROUPS: MenuGroup[] = [
  {
    title: 'PIC',
    staffTitle: 'Jadwal',
    items: [
      { label: 'PIC Dashboard', href: '/pic', icon: LayoutDashboard, color: 'text-indigo-500', pic: true },
      { label: 'Schedule', href: '/employee/schedule', icon: CalendarDays, color: 'text-violet-500' },
    ],
  },
  {
    title: 'Knowledge',
    items: [
      { label: 'Knowledge Base', href: '/employee/knowledge', icon: BookOpen, color: 'text-indigo-500' },
      { label: 'Product Knowledge', href: '/employee/product-knowledge', icon: PackageSearch, color: 'text-sky-500' },
    ],
  },
  {
    title: 'Finance',
    items: [
      { label: 'Petty Cash', href: '/employee/pettycash', icon: DollarSign, color: 'text-blue-500' },
      { label: 'Sales Return', href: '/employee/sales-returns', icon: ReceiptText, color: 'text-rose-500' },
    ],
  },
  {
    title: 'Development',
    items: [
      { label: 'Impact Visit Result', href: '/employee/impact-visits', icon: ClipboardCheck, color: 'text-emerald-500' },
    ],
  },
];

const PROFILE_HREF = '/employee/profile';

function TileInner({ item }: { item: MenuItem }) {
  const Icon = item.icon;
  return (
    <>
      <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-card">
        <Icon className={cn('h-4 w-4', item.color ?? 'text-muted-foreground')} />
      </span>
      <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight">{item.label}</span>
    </>
  );
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function FloatingMenu() {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session } = useSession();
  // The page the menu was opened on: navigating anywhere closes it by itself.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const isOpen = openedOn === pathname;
  const setIsOpen = (open: boolean) => setOpenedOn(open ? pathname : null);
  const menuRef = useRef<HTMLDivElement>(null);

  const employeeType = session?.user?.employeeType;
  const isPic = employeeType === 'pic_1' || employeeType === 'pic_2';

  function switchToDashboard() {
    // Clear any lingering "forced employee view" so /pic isn't immediately
    // bounced back here — see lib/pic-view.ts.
    document.cookie = `${EMPLOYEE_VIEW_COOKIE}=; path=/; max-age=0`;
    setIsOpen(false);
    router.push('/pic');
  }

  // Prevent body scroll when menu is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  // Task detail pages have a full-width submit bar right above the nav — the
  // FAB would sit on top of the submit button, so it's hidden there.
  const hideFab = isTaskDetailPath(pathname);

  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);

  return (
    <>
      {/* ── Floating Action Button (FAB) ── */}
      {!hideFab && (
        <button
          onClick={() => setIsOpen(true)}
          className={cn(
            'fixed right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full shadow-lg shadow-primary/30 transition-all duration-300 ease-out active:scale-95',
            'bg-primary text-primary-foreground hover:bg-primary/90'
          )}
          style={{ bottom: 'calc(var(--emp-bottom) + 1rem)' }}
          aria-label="Menu lainnya"
        >
          <Menu className="h-6 w-6" />
        </button>
      )}

      {/* ── Overlay & Slide-up Menu ── */}
      {isOpen && (
        <>
          {/* Transparent Black Overlay */}
          <div
            className="fixed inset-0 z-[55] bg-black/60 backdrop-blur-sm transition-opacity"
            onClick={() => setIsOpen(false)}
          />

          {/* Menu Container */}
          <div
            ref={menuRef}
            className="fixed inset-x-0 z-[60] transform transition-transform duration-300 ease-out"
            style={{ bottom: 'calc(var(--emp-bottom) + 0.75rem)' }}
          >
            <div className="mx-auto w-[calc(100%-2rem)] max-w-md overflow-hidden rounded-2xl border border-border bg-card shadow-2xl">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-border px-5 py-4">
                <h2 className="text-base font-bold text-foreground">More</h2>
                <button
                  onClick={() => setIsOpen(false)}
                  className="flex h-8 w-8 items-center justify-center rounded-full bg-secondary text-muted-foreground hover:text-foreground"
                  aria-label="Tutup menu"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Menu links, by group — scrolls on short phones */}
              <div
                className="space-y-4 overflow-y-auto p-3"
                style={{ maxHeight: 'calc(100dvh - var(--emp-bottom) - var(--emp-header-h) - 5rem)' }}
              >
                {MORE_MENU_GROUPS.map((group) => {
                  const items = group.items.filter((item) => !item.pic || isPic);
                  if (!items.length) return null;
                  return (
                    <section key={group.title}>
                      <p className="mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {isPic ? group.title : group.staffTitle ?? group.title}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        {items.map((item) => {
                          const active = !item.pic && isActive(item.href);
                          const cls = cn(
                            'flex min-h-14 items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors active:scale-[0.98]',
                            active
                              ? 'border-primary/30 bg-primary/10 text-primary'
                              : 'border-transparent bg-secondary/70 text-foreground hover:bg-secondary',
                          );
                          return item.pic ? (
                            <button key={item.href} type="button" onClick={switchToDashboard} className={cls}>
                              <TileInner item={item} />
                            </button>
                          ) : (
                            <Link key={item.href} href={item.href} className={cls} aria-current={active ? 'page' : undefined}>
                              <TileInner item={item} />
                            </Link>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}

                <Link
                  href={PROFILE_HREF}
                  className="flex items-center gap-3 border-t border-border px-1 pt-3 text-foreground"
                  aria-current={isActive(PROFILE_HREF) ? 'page' : undefined}
                >
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-secondary">
                    <UserCircle className="h-4 w-4 text-muted-foreground" />
                  </span>
                  <span className="flex-1 text-sm font-medium">Profile</span>
                  <ChevronRight className="h-4 w-4 text-muted-foreground/50" />
                </Link>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
