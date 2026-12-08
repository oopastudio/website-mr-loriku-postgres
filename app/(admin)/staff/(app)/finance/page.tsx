import { redirect } from 'next/navigation';

// /admin/finance had no page, so the storefront's 404 showed inside the back office. Finance opens on Bank
// transfers, as the menu does; that page says "Not available" to roles without finance (QA loop 2026-12-03, L1 T-23).
export default function FinanceIndex(): never {
  redirect('/staff/finance/bank');
}
