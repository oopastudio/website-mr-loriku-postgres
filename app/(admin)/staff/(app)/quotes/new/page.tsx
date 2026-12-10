import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { requireStaff } from '@/lib/auth/staff';
import { can } from '@/lib/permissions';
import { createQuoteAction } from '../actions';
import { Editor, FindItems } from '../Editor';
import { findVariants, listCompanies } from '../data';
import { Flash } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { staffTr } from '@/lib/i18n/server';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Create draft order') }; }

export default async function NewQuotePage({ searchParams }: { searchParams: Promise<{ find?: string; company?: string; ok?: string; error?: string }> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'quote.create')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const orgId = s.actor.organisationId;
  const [companies, found] = await Promise.all([listCompanies(orgId), findVariants(orgId, sp.find, Number(sp.company) || null)]); // the account's prices (QA loop 2026-12-03, S2-1)
  return (
    <>
      <p><a className="adm-back" href="/staff/quotes">{tr('Back')}</a></p>
      <h1>{tr('Create draft order')}</h1>
      <Flash ok={sp.ok} error={sp.error} />
      <FindItems path="/staff/quotes/new" find={sp.find} error={sp.error} />
      <Editor action={createQuoteAction} hidden={{ key: randomUUID(), ...(sp.find ? { find: sp.find } : {}) }} companies={companies} lines={[]} found={found} find={sp.find} submit={tr('Save draft')} />
    </>
  );
}
