import { and, asc, eq } from 'drizzle-orm';
import { writeAudit } from '@/lib/audit';
import { currentOrgId, withOrg, type Tx } from '@/lib/db/client';
import { enqueue } from '@/lib/outbox';
import { requirePermission, type Actor } from '@/lib/permissions';
import { settings } from '@/modules/platform/schema';
import { contactMessages, newsletterSignups } from './schema';

// Contact messages and newsletter sign-ups from the public site (pre-production test 13 Dec 2026, findings 1, 15).
// Both are saved before the form says "thanks"; a contact message also queues an email to the shop through the
// outbox, the same way a quote request does.

const field = (c: Record<string, string>, ...keys: string[]) =>
  keys.map((k) => c[k] ?? Object.entries(c).find(([x]) => x.toLowerCase() === k.toLowerCase())?.[1]).find((v) => v?.trim())?.trim() ?? '';

/** The shop's address for website emails: the first email in the document_contact setting, else the Owners. */
async function shopAddress(tx: Tx) {
  const [contact] = await tx.select({ value: settings.value }).from(settings).where(eq(settings.key, 'document_contact'));
  return String(contact?.value ?? '').match(/[^\s,;]+@[^\s,;]+\.[^\s,;]+/)?.[0] ?? 'owner';
}

/** Saves a contact-form message and queues the email to the shop. `contact` is the form's fields, in order. */
export async function saveContactMessage(contact: Record<string, string>, ctx: { ip?: string | null } = {}) {
  const organisationId = currentOrgId();
  return withOrg(async (tx) => {
    const name = field(contact, 'name').slice(0, 150);
    const email = contact.email.trim().slice(0, 200);
    const phone = field(contact, 'phone').slice(0, 40);
    const body = contact.body.trim();
    const [row] = await tx.insert(contactMessages).values({ organisationId, name: name || null, email, phone: phone || null, body, fields: contact, ip: ctx.ip ?? null }).returning({ id: contactMessages.id });
    // Other fields the form sent (custom labels such as Organisation), as "Label: value" lines
    const extra = Object.entries(contact).filter(([k, v]) => v && !['name', 'email', 'phone', 'body', 'form'].includes(k.toLowerCase())).map(([k, v]) => `${k}: ${v.slice(0, 500)}`);
    await enqueue(tx, organisationId, 'email.send', { to: await shopAddress(tx), template: 'contact_message', params: { name, email, phone, extra: extra.join('\n'), message: body.slice(0, 10000) } });
    await writeAudit(tx, { organisationId, action: 'contact.message', entityType: 'contact_message', entityId: row.id, ip: ctx.ip ?? null });
    return { id: row.id };
  }, organisationId);
}

const cleanTags = (tags: string[]) => [...new Set(tags.map((t) => t.trim().toLowerCase().replace(/[^a-z0-9 _-]/g, '').slice(0, 40)).filter(Boolean))].slice(0, 10);

/** Saves a newsletter sign-up (one row per email; a second sign-up adds its tags). Consent time is the first sign-up. */
export async function saveNewsletterSignup(emailInput: string, tagsInput: string[], ctx: { ip?: string | null } = {}) {
  const organisationId = currentOrgId();
  const email = emailInput.trim().toLowerCase().slice(0, 200);
  const tags = cleanTags(['newsletter', ...tagsInput]);
  const source = tags.find((t) => t !== 'newsletter') ?? null;
  return withOrg(async (tx) => {
    const [existing] = await tx.select().from(newsletterSignups).where(and(eq(newsletterSignups.organisationId, organisationId), eq(newsletterSignups.email, email))).for('update');
    if (existing) {
      const merged = cleanTags([...existing.tags.split(','), ...tags]).join(',').slice(0, 500);
      await tx.update(newsletterSignups).set({ tags: merged, updatedAt: new Date() }).where(eq(newsletterSignups.id, existing.id));
      return { created: false };
    }
    // A second request racing this one hits the unique key and only touches updated_at
    await tx.insert(newsletterSignups).values({ organisationId, email, tags: tags.join(','), source, ip: ctx.ip ?? null })
      .onConflictDoUpdate({ target: [newsletterSignups.organisationId, newsletterSignups.email], set: { updatedAt: new Date() } });
    return { created: true };
  }, organisationId);
}

/** Every sign-up, oldest first, for the staff CSV export (customer.export: Owner). The export is audited. */
export async function exportNewsletterSignups(actor: Actor, ctx: { ip?: string | null } = {}) {
  requirePermission(actor, 'customer.export');
  return withOrg(async (tx) => {
    const rows = await tx.select({ email: newsletterSignups.email, tags: newsletterSignups.tags, source: newsletterSignups.source, consentAt: newsletterSignups.consentAt, updatedAt: newsletterSignups.updatedAt })
      .from(newsletterSignups).where(eq(newsletterSignups.organisationId, actor.organisationId)).orderBy(asc(newsletterSignups.id));
    await writeAudit(tx, { organisationId: actor.organisationId, action: 'newsletter.export', actorStaffId: actor.staffId, entityType: 'newsletter_signups', after: { rows: rows.length }, ip: ctx.ip ?? null });
    return rows;
  }, actor.organisationId);
}
