export const METHOD: Record<string, string> = { sea: 'Sea', air: 'Air', courier: 'Courier' };
export const SHIP_PILL: Record<string, string> = { ordered: '', in_production: 'lim', in_transit: 'lim', at_port: 'warn', customs_clearance: 'warn', received: 'ok', delivered_to_client: 'ok' };
/** "2026-11-01" → "1 Nov 2026". */
export const fmtDay = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-AU', { timeZone: 'UTC', dateStyle: 'medium' }) : '—');
