import type { ReactNode } from 'react';

// Empty list: the message, then three faded placeholder rows under the real column headers, so an empty
// page still shows what the list will look like. The placeholders are hidden from screen readers.
const WIDTHS = ['70%', '50%', '85%', '60%', '40%', '75%'];

export function EmptyRows({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <>
      <tr className="adm-empty-msg">
        <td colSpan={cols}><div>{children}</div></td>
      </tr>
      {[0, 1, 2].map((r) => (
        <tr key={r} className="adm-skel-row" aria-hidden="true">
          {Array.from({ length: cols }, (_, c) => (
            <td key={c}>
              <span className="adm-skel" style={{ width: WIDTHS[(r + c) % WIDTHS.length] }} />
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}

/** A whole table for a page that has no list yet: headers, the message and placeholder rows. */
export function EmptyTable({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="adm-table-wrap">
      <table className="adm-table">
        <thead>
          <tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr>
        </thead>
        <tbody>
          <EmptyRows cols={headers.length}>{children}</EmptyRows>
        </tbody>
      </table>
    </div>
  );
}
