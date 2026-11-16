// Helpers for the shape mysql2 results come back in through drizzle: `execute()` returns [rows, fields]
// for a SELECT and [ResultSetHeader, undefined] for INSERT/UPDATE/DELETE.

type Header = { affectedRows?: number; insertId?: number };

/** The rows of a raw `tx.execute(sql\`select …\`)`. */
export function rowsOf<T = Record<string, unknown>>(result: unknown): T[] {
  const first = Array.isArray(result) ? result[0] : result;
  return (Array.isArray(first) ? first : []) as T[];
}

/** Rows changed by an UPDATE or DELETE (replaces `.returning()` used as a success check). */
export function affectedRows(result: unknown): number {
  const first = (Array.isArray(result) ? result[0] : result) as Header;
  return Number(first?.affectedRows ?? 0);
}

/** The auto-increment id of the first row an INSERT added. */
export function insertId(result: unknown): number {
  const first = (Array.isArray(result) ? result[0] : result) as Header;
  return Number(first?.insertId ?? 0);
}
