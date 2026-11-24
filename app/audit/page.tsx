'use client';

import PanelPageHeader from '@/components/shared/PanelPageHeader';
// app/audit/page.tsx — Audit dashboard landing page.

import { useEffect, useState, useCallback } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { STATUS_LABELS as ISSUE_STATUS_LABELS } from '@/lib/issues';
import { AlertTriangle, ArrowRight, Banknote, CheckCircle2, ClipboardCheck, Eye, FileText, Loader2, AlertCircle, ScanLine, Shield, Wallet } from 'lucide-react';

type IssueStatus = 'reported' | 'in_review' | 'solved' | 'completed';

interface AuditIssue {
  id: string;
  status: IssueStatus;
}

export default function AuditDashboardPage() {
  const { data: session, status: authStatus } = useSession();
  const router = useRouter();
  const role = (session?.user as any)?.role as string | undefined;
  const isAudit = role === 'audit' || role === 'it';

  const [issues, setIssues]   = useState<AuditIssue[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (authStatus === 'loading') return;
    if (!session)  { router.replace('/login'); return; }
    if (!isAudit)  router.replace('/');
  }, [authStatus, session, isAudit, router]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res  = await fetch('/api/audit/issues', { cache: 'no-store' });
      const data = await res.json();
      setIssues(data.issues ?? []);
    } catch {
      // silent
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (isAudit) load(); }, [isAudit, load]);

  if (authStatus === 'loading' || !session) return (
    <div className="flex min-h-full items-center justify-center bg-slate-50"><Loader2 className="h-6 w-6 animate-spin text-amber-400" /></div>
  );

  if (!isAudit) return (
    <div className="flex min-h-full flex-col items-center justify-center gap-4 bg-slate-50 p-8 text-center">
      <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-red-50"><Shield className="h-8 w-8 text-red-500" /></div>
      <p className="text-base font-bold text-slate-800">Access Restricted</p>
      <p className="text-sm text-slate-500">Only Audit users can view this page.</p>
    </div>
  );

  const stats = {
    reported:  issues.filter(i => i.status === 'reported').length,
    in_review: issues.filter(i => i.status === 'in_review').length,
    solved:    issues.filter(i => i.status === 'solved').length,
    completed: issues.filter(i => i.status === 'completed').length,
  };

  const cards = [
    { label: ISSUE_STATUS_LABELS.reported,  value: stats.reported,  color: '#f59e0b', Icon: AlertCircle },
    { label: ISSUE_STATUS_LABELS.in_review, value: stats.in_review, color: '#3b82f6', Icon: Eye },
    { label: ISSUE_STATUS_LABELS.solved,    value: stats.solved,    color: '#8b5cf6', Icon: CheckCircle2 },
    { label: ISSUE_STATUS_LABELS.completed, value: stats.completed, color: '#10b981', Icon: CheckCircle2 },
  ];

  return (
    <div className="min-h-full bg-slate-50">
      <PanelPageHeader
        scope="Audit"
        title="Dashboard"
        subtitle={<>

            {issues.length} issue{issues.length !== 1 ? 's' : ''} routed to Audit

        </>}
      />

      <div className="space-y-6 p-6 lg:p-8">
        {loading ? (
          <div className="flex items-center justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-amber-400" /></div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {cards.map(({ label, value, color, Icon }) => (
              <div key={label} className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-4 shadow-sm">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl" style={{ background: color + '15' }}>
                  <Icon className="h-5 w-5" style={{ color }} />
                </div>
                <div>
                  <p className="text-2xl font-bold tabular-nums" style={{ color }}>{value}</p>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">{label}</p>
                </div>
              </div>
            ))}
          </div>
        )}

        {[
          {
            title: 'Pemeriksaan Kas',
            links: [
              { href: '/audit/cek-modal', label: 'Cek Modal', hint: 'Hitung uang modal kasir', Icon: Banknote },
              { href: '/audit/cek-petty-cash', label: 'Cek Petty Cash', hint: 'Cocokkan struk & hitung kas', Icon: Wallet },
              { href: '/audit/berita-acara', label: 'Berita Acara', hint: 'Lihat & cetak', Icon: FileText },
            ],
          },
          {
            title: 'Cek Bin & Stock Opname',
            links: [
              { href: '/audit/bin-progress', label: 'Progres Cek Bin', hint: 'Semua bin & harian per toko, benar vs salah', Icon: ScanLine },
              { href: '/audit/stock-opname', label: 'Stock Opname', hint: 'Hasil SO toko dari Business Central', Icon: ClipboardCheck },
              { href: '/audit/berita-acara-so', label: 'Berita Acara SO', hint: 'BA SO & Surat Pernyataan', Icon: FileText },
            ],
          },
        ].map(({ title, links }) => (
        <div key={title}>
          <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{title}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            {links.map(({ href, label, hint, Icon }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 shadow-sm transition hover:border-amber-300 hover:bg-amber-50/50"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold text-slate-900">{label}</span>
                  <span className="block truncate text-xs text-slate-500">{hint}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-slate-300" />
              </Link>
            ))}
          </div>
        </div>
        ))}

        <Link
          href="/audit/issues"
          className="flex items-center justify-between rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm font-bold text-amber-700 transition-colors hover:bg-amber-100"
        >
          <span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" />Review issue reports</span>
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </div>
  );
}
