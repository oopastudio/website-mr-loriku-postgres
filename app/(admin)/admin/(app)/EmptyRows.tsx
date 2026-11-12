import type { ReactNode } from 'react';

// Empty list: one row across every column with the message centred in it, under the real column headers.
export function EmptyRows({ cols, children }: { cols: number; children: ReactNode }) {
  return (
    <tr className="adm-empty-msg">
      <td colSpan={cols}><div>{children}</div></td>
    </tr>
  );
}

/** A whole table for a page that has no list yet: the headers and the message. */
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
