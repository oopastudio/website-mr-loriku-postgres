// One A4 layout for every document the business sends out: purchase orders, quotes, pro forma invoices and
// invoices. The loaders in ./load.ts turn a record into a Doc; this file only draws it. Set in Inter (the
// website's face) so Tetun accents and the minus sign render. The fonts are WOFF 1 copies in ./fonts
// (@fontsource/inter 5.3, OFL): react-pdf can't read the WOFF2 files the website uses. Logo from public/assets.

import { join } from 'node:path';
import { Document, Font, Image, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';

export type DocLine = { description: string; detail?: string; quantity: number; unit?: string; amount?: string };
export type Doc = {
  title: string; // Purchase order | Quote | Pro forma invoice | Invoice
  number: string;
  status?: string; // shown under the number when the document isn't final (Draft, Void, Expired)
  from: string[]; // the business: name first
  to: { heading: string; lines: string[] };
  shipTo?: { heading: string; lines: string[] };
  meta: [string, string][];
  prices: boolean; // false = quantities only (a role that can't see costs)
  lines: DocLine[];
  totals: { label: string; value: string; strong?: boolean }[];
  notes: { heading: string; text: string }[];
  footer?: string;
};

const fonts = join(process.cwd(), 'modules/documents/fonts');
Font.register({ family: 'Inter', fonts: [400, 500, 700].map((w) => ({ src: join(fonts, `inter-latin-${w}-normal.woff`), fontWeight: w })) });
Font.registerHyphenationCallback((word) => [word]); // never hyphenate names or SKUs
const LOGO = join(process.cwd(), 'public/assets/ml-logo-wide-dark.png');

const INK = '#111111';
const INK_2 = '#5c5c5c';
const RULE = '#dcdcdc';
const s = StyleSheet.create({
  page: { fontFamily: 'Inter', fontSize: 9, color: INK, paddingTop: 40, paddingBottom: 64, paddingHorizontal: 48, lineHeight: 1.4 },
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 32 },
  logo: { width: 142, height: 36 },
  titleBox: { alignItems: 'flex-end' },
  title: { fontSize: 20, fontWeight: 700, lineHeight: 1.15 },
  number: { fontSize: 11, fontWeight: 500, marginTop: 4 },
  status: { fontSize: 9, fontWeight: 700, color: '#b42318', marginTop: 4 },
  parties: { flexDirection: 'row', marginBottom: 24 },
  party: { flex: 1, paddingRight: 16 },
  heading: { fontSize: 8, fontWeight: 700, color: INK_2, marginBottom: 4 },
  strong: { fontWeight: 700 },
  meta: { width: 176 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  metaKey: { color: INK_2 },
  table: { borderTopWidth: 1, borderTopColor: INK },
  row: { flexDirection: 'row', paddingVertical: 6, borderBottomWidth: 0.5, borderBottomColor: RULE },
  th: { fontSize: 8, fontWeight: 700, color: INK_2 },
  cNo: { width: 20 },
  cDesc: { flex: 1, paddingRight: 8 },
  cQty: { width: 44, textAlign: 'right' },
  cUnit: { width: 76, textAlign: 'right' },
  cAmt: { width: 80, textAlign: 'right' },
  detail: { fontSize: 8, color: INK_2, marginTop: 1 },
  totals: { alignSelf: 'flex-end', width: 236, marginTop: 8 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 },
  grand: { borderTopWidth: 1, borderTopColor: INK, marginTop: 4, paddingTop: 6, fontSize: 11, fontWeight: 700 },
  notes: { marginTop: 24 },
  note: { marginBottom: 12 },
  // Page furniture, drawn on every page. Separate absolute pieces: react-pdf drops a fixed row container.
  footRule: { position: 'absolute', left: 48, right: 48, bottom: 44, borderTopWidth: 0.5, borderTopColor: RULE },
  foot: { position: 'absolute', bottom: 28, fontSize: 7.5, color: INK_2 },
});

function DocPdf({ d }: { d: Doc }) {
  return (
    <Document title={`${d.title} ${d.number}`} author={d.from[0]} creator={d.from[0]} producer={d.from[0]}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an HTML img */}
          <Image src={LOGO} style={s.logo} />
          <View style={s.titleBox}>
            <Text style={s.title}>{d.title}</Text>
            <Text style={s.number}>{d.number}</Text>
            {d.status && <Text style={s.status}>{d.status}</Text>}
          </View>
        </View>

        <View style={s.parties}>
          <View style={s.party}>
            <Text style={s.heading}>From</Text>
            {d.from.map((l, i) => <Text key={i} style={i === 0 ? s.strong : undefined}>{l}</Text>)}
          </View>
          <View style={s.party}>
            <Text style={s.heading}>{d.to.heading}</Text>
            {d.to.lines.map((l, i) => <Text key={i} style={i === 0 ? s.strong : undefined}>{l}</Text>)}
            {d.shipTo && (
              <View style={{ marginTop: 8 }}>
                <Text style={s.heading}>{d.shipTo.heading}</Text>
                {d.shipTo.lines.map((l, i) => <Text key={i}>{l}</Text>)}
              </View>
            )}
          </View>
          <View style={s.meta}>
            {d.meta.map(([k, v]) => (
              <View key={k} style={s.metaRow}><Text style={s.metaKey}>{k}</Text><Text>{v}</Text></View>
            ))}
          </View>
        </View>

        <View style={s.table}>
          <View style={s.row} fixed>
            <Text style={[s.th, s.cNo]}>#</Text>
            <Text style={[s.th, s.cDesc]}>Description</Text>
            <Text style={[s.th, s.cQty]}>Qty</Text>
            {d.prices && <Text style={[s.th, s.cUnit]}>Unit price</Text>}
            {d.prices && <Text style={[s.th, s.cAmt]}>Amount</Text>}
          </View>
          {d.lines.map((l, i) => (
            <View key={i} style={s.row} wrap={false}>
              <Text style={s.cNo}>{i + 1}</Text>
              <View style={s.cDesc}>
                <Text>{l.description}</Text>
                {l.detail && <Text style={s.detail}>{l.detail}</Text>}
              </View>
              <Text style={s.cQty}>{l.quantity}</Text>
              {d.prices && <Text style={s.cUnit}>{l.unit ?? ''}</Text>}
              {d.prices && <Text style={s.cAmt}>{l.amount ?? ''}</Text>}
            </View>
          ))}
        </View>

        {d.prices && d.totals.length > 0 && (
          <View style={s.totals} wrap={false}>
            {d.totals.map((t) => (
              <View key={t.label} style={t.strong ? [s.totalRow, s.grand] : s.totalRow}>
                <Text>{t.label}</Text><Text>{t.value}</Text>
              </View>
            ))}
          </View>
        )}

        {d.notes.length > 0 && (
          <View style={s.notes}>
            {d.notes.map((n) => (
              <View key={n.heading} style={s.note} wrap={false}>
                <Text style={s.heading}>{n.heading}</Text>
                <Text>{n.text}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={s.footRule} fixed />
        <Text style={[s.foot, { left: 48 }]} fixed>{d.footer ?? d.from[0]}</Text>
        {/* No "page 1 of 2": react-pdf 4.9 drops render-prop text that is positioned absolutely */}
        <Text style={[s.foot, { right: 48, width: 240, textAlign: 'right' }]} fixed>{`${d.title} ${d.number}`}</Text>
      </Page>
    </Document>
  );
}

export const renderDoc = (d: Doc) => renderToBuffer(<DocPdf d={d} />);

/** The PDF as a response. inline: the browser shows it and "Save" names the file after the document. */
export async function pdfResponse(d: Doc) {
  const buf = await renderDoc(d);
  const name = `${d.title.toLowerCase().replace(/[^a-z]+/g, '-')}_${d.number.replace(/[^\w.-]+/g, '-')}.pdf`;
  return new Response(new Uint8Array(buf), {
    headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${name}"`, 'Cache-Control': 'no-store' },
  });
}
