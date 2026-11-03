export const METHOD: Record<string, string> = { sea: 'Sea', air: 'Air', courier: 'Courier' };
export const SHIP_PILL: Record<string, string> = { ordered: '', in_production: 'lim', in_transit: 'lim', at_port: 'warn', customs_clearance: 'warn', received: 'ok', delivered_to_client: 'ok' };
/** "2026-11-01" → "1 Nov 2026" (or the Tetun month). */
export { fmtDay } from '../data';
