import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { createQuoteAction } from '../actions';
import { Editor, FindItems } from '../Editor';
import { findVariants, listCompanies } from '../data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';

export const metadata: Metadata = { title: 'New quote' };

export default async function NewQuotePage({ searchParams }: { searchParams: Promise<{ find?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return <NotAllowed />;
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [companies, found] = await Promise.all([listCompanies(orgId), findVariants(orgId, sp.find)]);
  return (
    <>
      <p><a href="/admin/quotes">← Quotes</a></p>
      <h1>New quote</h1>
      <Flash ok={sp.ok} error={sp.error} />
      <FindItems path="/admin/quotes/new" find={sp.find} />
      <Editor action={createQuoteAction} hidden={{}} companies={companies} lines={[]} found={found} find={sp.find} submit="Save draft" />
    </>
  );
}
