// Helpers for the shape postgres-js results come back in through drizzle: `execute()` and a plain
// insert/update/delete resolve to a RowList, an array of rows that also carries `count` (rows changed).

/** The rows of a raw `tx.execute(sql\`select …\`)`. */
export function rowsOf<T = Record<string, unknown>>(result: unknown): T[] {
  return (Array.isArray(result) ? result : []) as T[];
}

/** Rows changed by an UPDATE or DELETE. */
export function affectedRows(result: unknown): number {
  return Number((result as { count?: number } | null)?.count ?? 0);
}

/**
 * postgres-js options shared by the site and the scripts. bigint (count(*), sum() of integers) and numeric
 * come back as JS numbers rather than strings, as they did from MySQL; every amount in this app is in cents
 * and far below 2^53. Sessions run in UTC so now() agrees with the UTC times the app reads and writes.
 */
export const pgOptions = {
  connection: { TimeZone: 'UTC' },
  onnotice: () => {},
  types: {
    int8: { to: 20, from: [20], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
    numeric: { to: 1700, from: [1700], serialize: (x: unknown) => String(x), parse: (x: string) => Number(x) },
  },
};

/**
 * Drizzle leaves timestamp parameters to the driver untouched (it formats its own), so a JS Date passed into a
 * raw sql`` template reached postgres-js as a Date and failed. Call after drizzle() has set its serializers.
 */
export function datesAsText(client: { options: { serializers: Record<number, (x: unknown) => unknown> } }) {
  for (const oid of [1082, 1114, 1184]) {
    const inner = client.options.serializers[oid];
    client.options.serializers[oid] = (x: unknown) => (x instanceof Date ? x.toISOString() : inner ? inner(x) : x);
  }
}
