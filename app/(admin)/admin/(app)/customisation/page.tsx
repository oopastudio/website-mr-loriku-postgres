import type { Metadata } from 'next';
import { requireStaff } from '@/lib/auth/staff';
import { withOrg } from '@/lib/db/client';
import { can, decide } from '@/lib/permissions';
import { staff } from '@/modules/identity/schema';
import { JOB_LABELS, JOB_STATUSES, jobBoard, type JobStatus } from '@/modules/orders/jobs';
import { diliDay } from '@/modules/platform/fx';
import { Flash, type FlashParams } from '../Flash';
import { NotAllowed } from '../NotAllowed';
import { money } from '../purchasing/data';
import { fmtDay as fmtFullDay } from '../data';
import { staffTr } from '@/lib/i18n/server';
import { EmptyTable } from '../EmptyRows';

export async function generateMetadata(): Promise<Metadata> { return { title: (await staffTr())('Customisation') }; }
const SERVICE: Record<string, string> = { embroidery: 'Embroidery', printing: 'Printing', alterations: 'Alterations' };
const fmtDay = (d: string, lang?: string) => (lang === 'tet' ? fmtFullDay(d, lang).replace(/ \d{4}$/, '') : new Date(`${d}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', day: 'numeric', month: 'short' }));

export default async function CustomisationPage({ searchParams }: { searchParams: FlashParams }) {
  const s = await requireStaff();
  const seesCost = decide(s.actor, 'cost.view').outcome === 'allow';
  if (!can(s.actor, 'customisation.view') && !can(s.actor, 'customisation.update_status')) return <NotAllowed />;
  const tr = await staffTr();
  const sp = await searchParams;
  const { jobs, people } = await withOrg(async (tx) => ({ jobs: await jobBoard(tx), people: await tx.select({ id: staff.id, name: staff.name }).from(staff) }), s.actor.organisationId);
  const names = new Map(people.map((p) => [p.id, p.name]));
  const today = diliDay();
  const columns = JOB_STATUSES.filter((st) => st !== 'cancelled');

  return (
    <>
      <div className="adm-between"><h1>{tr('Customisation')}</h1><a className="adm-btn ghost" href="/admin/customisation/logos">{tr('Customer logos')}</a></div>
      <p className="adm-muted">{/* Jobs start when the order is placed, paid or not (QA loop 2026-12-03, L1 O-14) */}{tr('Embroidery, printing and alterations from orders, as soon as they are placed, paid or not. A logo job waits for artwork, then the customer approves a proof before it is scheduled. Finished jobs stay here for a week.')}</p>
      <Flash {...sp} />
      {!jobs.length && (
        <EmptyTable headers={[tr('Job'), tr('Service'), tr('Sale'), tr('Due'), tr('Machine and operator')]}>
          {tr('No customisation jobs right now. They appear here when an order with customisation is placed.')}
        </EmptyTable>
      )}
      {jobs.length > 0 && (
        <div className="adm-board">
          {columns.map((st) => {
            const list = jobs.filter((x) => x.j.status === st);
            return (
              <section key={st} className="adm-board-col" aria-label={tr.msg(JOB_LABELS[st])}>
                <h2>{tr.msg(JOB_LABELS[st as JobStatus])} <span className="adm-muted">{list.length}</span></h2>
                {list.map(({ j, number, customer, lines, costCents }) => {
                  const late = j.dueOn && j.dueOn < today && st !== 'done';
                  const withNames = lines.filter((l) => l.names?.some((n) => n.trim()));
                  return (
                    <article key={j.id} className="adm-card">
                      <div className="adm-between">
                        <a href={`/admin/customisation/${j.id}`}><b>{j.number}</b></a>
                        {j.dueOn && <span className={`adm-pill ${late ? 'bad' : ''}`}>{late ? tr('Late: {date}', { date: fmtDay(j.dueOn, tr.lang) }) : tr('Due {date}', { date: fmtDay(j.dueOn, tr.lang) })}</span>}
                      </div>
                      <div className="adm-sub">{SERVICE[j.service] ? tr.msg(SERVICE[j.service]) : j.service} · <a href={`/admin/orders/${j.orderId}`}>{number}</a>{customer && ` · ${customer}`}</div>
                      {lines.map((l, i) => <div key={i} className="adm-sub">{l.quantity} × {l.title}</div>)}
                      {withNames.length > 0 && (
                        <div style={{ marginTop: 4 }}>
                          <span className="adm-sub">{tr('Names to add:')}</span> {withNames.flatMap((l) => l.names ?? []).filter((n) => n.trim()).join(', ')}
                        </div>
                      )}
                      {j.proofDecision === 'rejected' && st === 'awaiting_artwork' && <div style={{ marginTop: 4 }}><span className="adm-pill warn">{tr('Changes asked')}</span>{j.proofNote && <div className="adm-sub">“{j.proofNote}”</div>}</div>}
                      <div className="adm-sub" style={{ marginTop: 4 }}>
                        {[j.machine, j.operatorId ? names.get(j.operatorId) : null, j.scheduledOn ? tr('on {date}', { date: fmtDay(j.scheduledOn, tr.lang) }) : null].filter(Boolean).join(' · ') || tr('No machine or operator yet')}
                      </div>
                      {seesCost && costCents > 0 && <div className="adm-sub">{tr('Cost {amount}', { amount: money(costCents) })}</div>}
                    </article>
                  );
                })}
                {!list.length && <p className="adm-sub">{tr('None')}</p>}
              </section>
            );
          })}
        </div>
      )}
    </>
  );
}
