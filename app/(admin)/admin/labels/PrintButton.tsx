'use client';

/** The label comes from the server page, in the reader's language. */
export function PrintButton({ label = 'Print or save as PDF' }: { label?: string }) {
  return <button className="adm-btn" onClick={() => window.print()}>{label}</button>;
}
