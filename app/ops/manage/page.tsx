// app/ops/manage/page.tsx
//
// The store-by-store "Manage" workspace was merged into Employees
// (2026-11-24, by request) — old links land there.

import { redirect } from 'next/navigation';

export default function OpsManagePage() {
  redirect('/ops/employees');
}
