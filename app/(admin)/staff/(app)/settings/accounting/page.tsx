import { redirect } from 'next/navigation';

// Accounting sync moved under Finance; old links land there.
export default async function OldAccountingPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  redirect(`/staff/finance/accounting?${new URLSearchParams(await searchParams)}`);
}
