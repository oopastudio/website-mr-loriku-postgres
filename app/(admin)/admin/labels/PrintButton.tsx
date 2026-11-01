'use client';

export function PrintButton() {
  return <button className="adm-btn" onClick={() => window.print()}>Print or save as PDF</button>;
}
