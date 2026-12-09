import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can } from '@/lib/permissions';
import { allLogos } from '@/modules/portal/logos';
import { LogoUpload } from '@/components/portal/LogoUpload.client';
import { Flash, type FlashParams } from '../../Flash';
import { NotAllowed } from '../../NotAllowed';
import { EmptyRows } from '../../EmptyRows';
import { canAccounts } from '../../access';
import { staffTr } from '@/lib/i18n/server';
import { setLogoSetUpAction, staffAddLogoAction, staffRemoveLogoAction } from './actions';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Customer logos') }; }
const day = (d: Date) => d.toLocaleDateString('en-AU', { timeZone: 'Asia/Dili', day: 'numeric', month: 'short', year: 'numeric' });

// (Han, 4 Dec 2026) Every logo saved on a customer's account. Staff add the ones already digitised and mark a
// logo set up once it is; a set-up logo pays no setup fee when the customer picks it on the embroidery page.
export default async function CustomerLogosPage({ searchParams }: { searchParams: Promise<{ q?: string } & Awaited<FlashParams>> }) {
  const s = await requireStaff();
  if (!can(s.actor, 'customisation.view') && !can(s.actor, 'customisation.update_status')) return <NotAllowed />;
  const edit = can(s.actor, 'customisation.update_status');
  const tr = await staffTr();
  const sp = await searchParams;
  const q = (sp.q ?? '').slice(0, 100);
  const rows = await withOrg((tx) => allLogos(tx, q), s.actor.organisationId);

  return (
    <>
      <p><a className="adm-back" href="/staff/customisation">{tr('Back')}</a></p>
      <h1>{tr('Customer logos')}</h1>
      <p className="adm-muted">{tr('Logos saved on customers’ accounts. Customers pick one when they order embroidery; a logo marked set up pays no setup fee.')}</p>
      <Flash {...sp} />
      {edit && (
        <details key={sp.ok ?? ''} className="adm-card" style={{ marginBottom: 24 }}>
          <summary><b>{tr('Add a logo to a customer’s account')}</b></summary>
          <LogoUpload action={staffAddLogoAction} submit={tr('Save the logo')} ownerField setUpField admin />
        </details>
      )}
      <form className="adm-filters" role="search">
        <input className="grow" name="q" defaultValue={q} placeholder={tr('Customer, code or logo name')} aria-label={tr('Search logos')} />
        <button className="adm-btn ghost">{tr('Search')}</button>
      </form>
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead><tr><th>{tr('Logo')}</th><th>{tr('Name')}</th><th>{tr('Customer')}</th><th>{tr('Added')}</th><th>{tr('Setup')}</th>{edit && <th>{tr('Actions')}</th>}</tr></thead>
          <tbody>
            {rows.length ? rows.map((l) => (
              <tr key={l.id}>
                <td><a href={l.path} target="_blank" rel="noopener"><img src={l.path} alt={l.name} width={48} height={48} style={{ objectFit: 'contain', background: '#fafafa', borderRadius: 6 }} /></a></td>
                <td>{l.name}</td>
                <td>{l.ownerHref && canAccounts(s.actor) ? <a href={l.ownerHref}>{l.owner}</a> : l.owner}</td>
                <td>{day(l.createdAt)}<div className="adm-sub">{l.addedBy === 'staff' ? tr('by staff') : l.addedBy === 'order' ? tr('from an order') : tr('by the customer')}</div></td>
                <td>{l.setUp ? <span className="adm-pill ok">{tr('Set up')}</span> : <span className="adm-pill warn">{tr('Not set up')}</span>}</td>
                {edit && (
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <form action={setLogoSetUpAction} style={{ display: 'inline' }}>
                      <input type="hidden" name="id" value={l.id} /><input type="hidden" name="on" value={l.setUp ? 'no' : 'yes'} />
                      <button className="adm-btn ghost adm-logo-toggle">{l.setUp ? tr('Mark not set up') : tr('Mark set up')}</button>
                    </form>{' '}
                    <form action={staffRemoveLogoAction} style={{ display: 'inline' }}>
                      <input type="hidden" name="id" value={l.id} />
                      <button className="adm-btn ghost">{tr('Remove')}</button>
                    </form>
                  </td>
                )}
              </tr>
            )) : <EmptyRows cols={edit ? 6 : 5}>{q ? tr('No logos match.') : tr('No saved logos yet.')}</EmptyRows>}
          </tbody>
        </table>
      </div>
    </>
  );
}
