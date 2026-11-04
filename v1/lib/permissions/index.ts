// Server-side authorisation (brief A4.3). Every server action and API route calls requirePermission();
// hiding a button is never the control. Pure functions over the actor's grants, which identity loads
// from the database (role_permissions + staff_roles) when it resolves a session.

import type { Effect, Permission, RoleKey, Rule } from './matrix';

export type Grant = { role: RoleKey; permission: Permission; effect: Effect; rule: Rule | null; locationId: number | null };

export type Actor = {
  organisationId: number;
  staffId: number;
  name: string;
  roles: { role: RoleKey; locationId: number | null }[];
  grants: Grant[];
};

export type Decision =
  | { outcome: 'allow'; rule: null }
  | { outcome: 'limited'; rule: Rule }
  | { outcome: 'approval'; rule: null }
  | { outcome: 'deny'; rule: null };

export class PermissionDenied extends Error {
  readonly status = 403;
  constructor(readonly permission: Permission) {
    super(`Not allowed: ${permission}`);
  }
}

const RANK: Record<Decision['outcome'], number> = { allow: 3, limited: 2, approval: 1, deny: 0 };

/**
 * What the actor may do for `permission`, at `locationId` when the action is location-bound.
 * A grant counts when its role is bound to that location or to every location (locationId null).
 * When several roles grant the same permission the most permissive wins: allow > limited > approval. Two
 * limited grants combine: lists are joined and the higher number wins (two report scopes give both).
 */
export function decide(actor: Actor, permission: Permission, opts: { locationId?: number | null } = {}): Decision {
  let best: Decision = { outcome: 'deny', rule: null };
  for (const g of actor.grants) {
    if (g.permission !== permission) continue;
    if (opts.locationId != null && g.locationId != null && g.locationId !== opts.locationId) continue;
    const d: Decision =
      g.effect === 'limited' ? { outcome: 'limited', rule: g.rule ?? {} } : { outcome: g.effect, rule: null };
    if (d.outcome === 'limited' && best.outcome === 'limited') best = { outcome: 'limited', rule: mergeRules(best.rule, d.rule) };
    else if (RANK[d.outcome] > RANK[best.outcome]) best = d;
  }
  return best;
}

function mergeRules(a: Rule, b: Rule): Rule {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const w = out[k];
    if (Array.isArray(w) && Array.isArray(v)) out[k] = [...new Set([...w, ...v])];
    else if (typeof w === 'number' && typeof v === 'number') out[k] = Math.max(w, v);
    else if (w === undefined) out[k] = v;
  }
  return out as Rule;
}

/** Which customer contact details this person sees (customer.view_contact; Logistics: delivery address and phone). */
export function contactFields(actor: Actor) {
  const d = decide(actor, 'customer.view_contact');
  if (d.outcome === 'allow') return { email: true, phone: true, address: true };
  const f = d.outcome === 'limited' ? ((d.rule.fields as string[] | undefined) ?? []) : [];
  return { email: f.includes('email'), phone: f.includes('phone'), address: f.includes('delivery_address') };
}

/**
 * Throws PermissionDenied unless the actor has the permission (allowed, limited or via approval).
 * Callers must handle 'approval' (create an approval request instead of acting) and 'limited'
 * (apply the rule) themselves; the decision says which.
 */
export function requirePermission(actor: Actor | null, permission: Permission, opts: { locationId?: number | null } = {}): Decision {
  if (!actor) throw new PermissionDenied(permission);
  const d = decide(actor, permission, opts);
  if (d.outcome === 'deny') throw new PermissionDenied(permission);
  return d;
}

/** For showing or hiding menu items and buttons (never the control itself). */
export function can(actor: Actor | null, permission: Permission, opts: { locationId?: number | null } = {}): boolean {
  return !!actor && decide(actor, permission, opts).outcome !== 'deny';
}
