// One A4 layout for every document the business sends out, drawn after the Shopify Order Printer templates
// (Quote, Invoice, Purchase order): title and number top left, logo top right, three party columns, a grey
// summary strip, the items table, totals with the note beside them, and on invoices the payment block.
// Sizes are the templates' CSS pixels × 0.75 (react-pdf works in points). The loaders in ./load.ts turn a
// record into a Doc; this file only draws it. Poppins (the templates' face) as WOFF 1 copies in ./fonts
// (@fontsource/poppins 5.3, OFL): react-pdf can't read WOFF2.

import { join } from 'node:path';
import { Document, Font, Image, Page, renderToBuffer, StyleSheet, Text, View } from '@react-pdf/renderer';
import type { Style } from '@react-pdf/types';

export type Thumb = { data: Buffer; format: 'jpg' | 'png' } | null;
/** A table row. item = one product line; group = product + colour with its sizes below; size = one size of
 *  a group; cust = customisation (embroidery, print) under the product it belongs to. */
export type Row = {
  kind: 'item' | 'group' | 'size' | 'cust';
  title: string;
  variant?: string;
  sku?: string;
  thumb?: Thumb;
  supplierSku?: string;
  unit?: string;
  was?: string; // price before discount, struck through above the unit price
  qty: number;
  tax?: string;
  amount?: string;
  last?: boolean; // last row of its group: draws the rule under it
  indent?: boolean; // cust row under a single item (indented) rather than under a group's header
};
export type Block = {
  label: string;
  name?: string;
  lines?: string[];
  kv?: [string, string][];
};
export type Doc = {
  title: string; // Purchase order | Quote | Pro forma invoice | Invoice
  numberLabel: string; // "Quote no"
  number: string;
  date: string;
  headExtra: [string, string][]; // smaller lines under the date: PO / Ref, Valid until, Due date
  status?: string; // Draft, Void, Paid, Expired …
  supplier?: string; // purchase orders: the supplier, as the main heading
  parties: Block[];
  strip: [string, string][];
  section: string; // Items | Products
  table: 'sales' | 'po';
  prices: boolean; // false = quantities only (a role that can't see costs)
  thumbs: boolean;
  groups: Row[][]; // each inner list stays on one page
  totals: { label: string; value: string; kind?: 'grand' | 'due' }[];
  notes: { label: string; text: string; strong?: boolean }[];
  pay?: {
    grid: [string, string][];
    bank: string[];
    fees?: string;
    contact: string[];
  };
  author: string;
};

const fonts = join(process.cwd(), 'modules/documents/fonts');
Font.register({
  family: 'Poppins',
  fonts: [400, 500, 600, 700].map((w) => ({
    src: join(fonts, `poppins-latin-${w}-normal.woff`),
    fontWeight: w,
  })),
});
Font.registerHyphenationCallback((word) => [word]); // never hyphenate names or SKUs
const LOGO = join(process.cwd(), 'public/assets/ml-logo-wide-dark.png');

const INK = '#0d0d0d';
const INK_2 = '#4a4742';
const MUTED = '#6e6a64';
const GREY = '#f1f0ed';
const RULE = '#e8e5e0';
const GAP = 34; // 12mm
const s = StyleSheet.create({
  page: {
    fontFamily: 'Poppins',
    color: INK,
    paddingTop: 51,
    paddingBottom: 40,
    paddingHorizontal: 45.35,
  },
  // Text settings sit on a wrapper, not the Page: render-prop text (the page number) vanishes when the Page sets lineHeight.
  body: { flexGrow: 1, fontSize: 8.6, lineHeight: 1.6 },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  h1: { fontSize: 27, fontWeight: 600, lineHeight: 1, letterSpacing: -0.3 },
  headRow: { fontSize: 9.75, lineHeight: 1.4 },
  headExtra: { fontSize: 8.6, color: INK_2, marginTop: 1.5 },
  status: { fontSize: 8.6, fontWeight: 700, color: '#b42318', marginTop: 3 },
  logo: { width: 150, height: 38 },
  lbl: { fontSize: 7.5, fontWeight: 500, color: MUTED, marginBottom: 5.25 },
  muted: { color: MUTED },
  parties: { flexDirection: 'row', marginTop: 27, minHeight: 116 },
  partyName: { fontSize: 9.75, fontWeight: 700, marginBottom: 3 },
  addr: { fontSize: 8.6, color: INK_2, lineHeight: 1.8 }, // react-pdf multiplies lineHeight by the same style's fontSize
  kv: { flexDirection: 'row', paddingVertical: 1.5 },
  kvKey: { color: MUTED, minWidth: 31.5, marginRight: 7.5 },
  kvVal: { fontWeight: 700, flex: 1 },
  supplier: { marginTop: 25.5 },
  supplierName: { fontSize: 15, fontWeight: 700, lineHeight: 1.25 },
  poSub: { flexDirection: 'row', marginTop: 16.5 },
  strip: {
    flexDirection: 'row',
    backgroundColor: GREY,
    borderRadius: 1.5,
    paddingVertical: 11.25,
    paddingHorizontal: 12.75,
    marginTop: 27,
    marginBottom: 12,
  },
  stripLbl: {
    fontSize: 8.6,
    fontWeight: 500,
    color: MUTED,
    marginBottom: 5.25,
  },
  stripVal: { fontSize: 13.9, fontWeight: 700, lineHeight: 1.2 },
  secHead: { fontSize: 10.1, fontWeight: 600, marginTop: 21 },
  table: { marginTop: 7.5, fontSize: 9.75, lineHeight: 1.6 },
  thead: { flexDirection: 'row', backgroundColor: GREY },
  th: {
    fontSize: 8.6,
    fontWeight: 500,
    color: MUTED,
    paddingVertical: 5.25,
    paddingHorizontal: 6,
  },
  row: { flexDirection: 'row' },
  td: { paddingVertical: 6.75, paddingHorizontal: 6 },
  rule: { borderBottomWidth: 0.75, borderBottomColor: RULE },
  r: { textAlign: 'right' },
  t: { fontWeight: 500 },
  v: { color: INK_2 },
  sku: { color: MUTED, fontSize: 9 },
  was: { color: MUTED, fontSize: 9, textDecoration: 'line-through' },
  bold: { fontWeight: 700 },
  it: { flexDirection: 'row', alignItems: 'flex-start' },
  thumb: {
    width: 28.5,
    height: 28.5,
    objectFit: 'cover',
    borderWidth: 0.75,
    borderColor: '#ecebe7',
    borderRadius: 1.5,
    marginRight: 7.5,
  },
  thumbPh: {
    width: 28.5,
    height: 28.5,
    backgroundColor: GREY,
    borderRadius: 1.5,
    marginRight: 7.5,
  },
  sub: { fontSize: 9.4, color: INK_2 },
  sz: { color: INK, fontWeight: 500 },
  ctag: {
    fontSize: 8.25,
    fontWeight: 500,
    color: INK,
    backgroundColor: '#ecebe7',
    borderRadius: 1.5,
    paddingHorizontal: 4.5,
    paddingVertical: 0.75,
    marginRight: 4.5,
  },
  totRow: { flexDirection: 'row', alignItems: 'flex-start', marginTop: 10.5 },
  totNote: {
    flex: 1,
    paddingTop: 3.75,
    marginRight: GAP,
    fontSize: 9.75,
    color: INK_2,
    lineHeight: 1.8,
  },
  totals: { width: '46%', fontSize: 9.75 },
  totLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 3.75,
    paddingHorizontal: 6,
  },
  grand: {
    backgroundColor: GREY,
    paddingVertical: 6,
    fontWeight: 700,
    fontSize: 10.9,
  },
  due: { fontWeight: 700, fontSize: 12.4 },
  payFoot: {
    marginTop: 'auto',
    borderTopWidth: 2.25,
    borderTopColor: '#cfcfca',
    borderStyle: 'dotted',
    paddingTop: 12,
    fontSize: 7.9,
    lineHeight: 1.8,
    color: INK_2,
  },
  payCols: { flexDirection: 'row' },
  payKey: { color: MUTED, width: 62 },
  payVal: { color: INK, fontWeight: 500, flex: 1 },
  pageNo: {
    position: 'absolute',
    bottom: 17,
    left: 45.35,
    right: 45.35,
    textAlign: 'right',
    fontSize: 6.4,
    color: '#9a968f',
  },
});

// Column widths, as in the templates.
const COLS = {
  sales: [
    ['Description', '52%'],
    ['Unit price', '17%'],
    ['Qty', '11%'],
    ['Amount', '20%'],
  ],
  po: [
    ['Product', '42%'],
    ['Supplier SKU', '15%'],
    ['Qty', '8%'],
    ['Cost', '12%'],
    ['Tax', '8%'],
    ['Total', '15%'],
  ],
  poBlind: [
    ['Product', '62%'],
    ['Supplier SKU', '23%'],
    ['Qty', '15%'],
  ],
} as const;

function Party({ b, gap, last }: { b: Block; gap: number; last: boolean }) {
  return (
    <View style={{ flexGrow: 1, flexBasis: 0, marginRight: last ? 0 : gap }}>
      <Text style={s.lbl}>{b.label}</Text>
      {b.name && <Text style={s.partyName}>{b.name}</Text>}
      {b.lines?.map((l, i) => (
        <Text key={i} style={s.addr}>
          {l}
        </Text>
      ))}
      {b.kv?.map(([k, v]) => (
        <View key={k} style={s.kv}>
          <Text style={s.kvKey}>{k}</Text>
          <Text style={s.kvVal}>{v}</Text>
        </View>
      ))}
    </View>
  );
}

function ThumbBox({ t }: { t?: Thumb }) {
  // eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an HTML img
  return t ? <Image src={t} style={s.thumb} /> : <View style={s.thumbPh} />;
}

function Describe({ r, d }: { r: Row; d: Doc }) {
  if (r.kind === 'size') {
    return (
      <Text style={s.sub}>
        <Text style={s.sz}>{r.title}</Text>
        {r.sku ? <Text style={s.sku}>{` · SKU: ${r.sku}`}</Text> : null}
      </Text>
    );
  }
  if (r.kind === 'cust') {
    return (
      <View style={[s.row, { alignItems: 'center', flexWrap: 'wrap' }]}>
        <Text style={s.ctag}>Customisation</Text>
        <Text style={s.t}>
          {r.title}
          {r.sku ? <Text style={[s.sku, { fontWeight: 400 }]}>{` · SKU: ${r.sku}`}</Text> : null}
        </Text>
      </View>
    );
  }
  const text = (
    <View style={d.thumbs ? { flex: 1 } : undefined}>
      <Text style={s.t}>{r.title}</Text>
      {r.variant ? <Text style={s.v}>{r.variant}</Text> : null}
      {r.sku && d.table === 'sales' ? <Text style={s.sku}>{`SKU: ${r.sku}`}</Text> : null}
    </View>
  );
  return d.thumbs ? (
    <View style={s.it}>
      <ThumbBox t={r.thumb} />
      {text}
    </View>
  ) : (
    text
  );
}

function TableRow({ r, d, rule }: { r: Row; d: Doc; rule: boolean }) {
  const cols = d.table === 'sales' ? COLS.sales : d.prices ? COLS.po : COLS.poBlind;
  const w = (i: number) => ({ width: cols[i][1] });
  const sub = r.kind === 'size' || r.kind === 'cust';
  const indent = r.kind === 'size' ? (d.thumbs ? 42 : 16.5) : r.kind === 'cust' && r.indent ? 16.5 : 6;
  const pad: Style = sub ? { paddingVertical: 3, paddingBottom: r.last ? 6.75 : 3 } : r.kind === 'group' ? { paddingBottom: 2.25 } : {};
  const cell = (i: number, extra?: Style | Style[]) => [s.td, pad, w(i), ...(Array.isArray(extra) ? extra : extra ? [extra] : [])];
  const subText = sub ? s.sub : undefined;
  return (
    <View style={[s.row, rule ? s.rule : {}]}>
      <View style={[...cell(0), { paddingLeft: indent }]}>
        <Describe r={r} d={d} />
      </View>
      {d.table === 'sales' ? (
        <>
          <View style={cell(1)}>
            {r.was ? <Text style={[s.was, s.r]}>{r.was}</Text> : null}
            <Text style={[s.r, subText ?? {}]}>{r.unit ?? ''}</Text>
          </View>
          <Text style={cell(2, [s.r, r.kind === 'group' ? s.bold : {}, subText ?? {}])}>{r.qty}</Text>
          <Text style={cell(3, [s.r, sub ? s.sub : s.bold])}>{r.amount ?? ''}</Text>
        </>
      ) : (
        <>
          <Text style={cell(1, s.v)}>{r.supplierSku ?? ''}</Text>
          <Text style={cell(2, s.r)}>{r.qty}</Text>
          {d.prices && <Text style={cell(3, s.r)}>{r.unit ?? ''}</Text>}
          {d.prices && <Text style={cell(4, s.r)}>{r.tax ?? ''}</Text>}
          {d.prices && <Text style={cell(5, [s.r, s.bold])}>{r.amount ?? ''}</Text>}
        </>
      )}
    </View>
  );
}

/** "Bank charges: please add $5 …" with the amounts in bold, as in the invoice template. */
const boldMoney = (t: string) =>
  t.split(/(\$[\d,.]+)/).map((p, i) =>
    i % 2 ? (
      <Text key={i} style={{ color: INK, fontWeight: 700 }}>
        {p}
      </Text>
    ) : (
      p
    ),
  );

function DocPdf({ d }: { d: Doc }) {
  const cols = d.table === 'sales' ? COLS.sales : d.prices ? COLS.po : COLS.poBlind;
  return (
    <Document title={`${d.title} ${d.number}`} author={d.author} creator={d.author} producer={d.author}>
      <Page size="A4" style={s.page}>
        <Text style={s.pageNo} fixed render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        <View style={s.body}>
          <View style={s.head}>
            <View>
              <Text style={s.h1}>{d.title}</Text>
              <Text style={[s.headRow, { marginTop: 4.5 }]}>
                <Text style={s.muted}>{`${d.numberLabel}: `}</Text>#{d.number}
              </Text>
              <Text style={[s.headRow, { marginTop: 0.75 }]}>
                <Text style={s.muted}>Date: </Text>
                {d.date}
              </Text>
              {d.headExtra.map(([k, v]) => (
                <Text key={k} style={s.headExtra}>
                  {`${k}: `}
                  <Text style={{ color: INK, fontWeight: 700 }}>{v}</Text>
                </Text>
              ))}
              {d.status && <Text style={s.status}>{d.status}</Text>}
            </View>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an HTML img */}
            <Image src={LOGO} style={s.logo} />
          </View>

          {d.supplier ? (
            <>
              <View style={s.supplier}>
                <Text style={[s.lbl, { marginBottom: 3 }]}>Supplier</Text>
                <Text style={s.supplierName}>{d.supplier}</Text>
              </View>
              <View style={s.poSub}>
                {d.parties.map((b, i) => (
                  <Party key={b.label} b={b} gap={28} last={i === d.parties.length - 1} />
                ))}
              </View>
            </>
          ) : (
            <View style={s.parties}>
              {d.parties.map((b, i) => (
                <Party key={b.label} b={b} gap={GAP} last={i === d.parties.length - 1} />
              ))}
            </View>
          )}

          <View style={s.strip} wrap={false}>
            {d.strip.map(([k, v]) => (
              <View key={k} style={{ flex: 1 }}>
                <Text style={s.stripLbl}>{k}</Text>
                <Text style={s.stripVal}>{v}</Text>
              </View>
            ))}
          </View>

          <Text style={s.secHead} minPresenceAhead={60}>
            {d.section}
          </Text>
          <View style={s.table}>
            <View style={s.thead} fixed>
              {cols.map(([h, w], i) => (
                <Text key={h} style={[s.th, { width: w }, i > (d.table === 'po' ? 1 : 0) ? s.r : {}]}>
                  {h}
                </Text>
              ))}
            </View>
            {d.groups.map((g, gi) => (
              <View key={gi} wrap={false}>
                {g.map((r, i) => (
                  <TableRow key={i} r={r} d={d} rule={i === g.length - 1} />
                ))}
              </View>
            ))}
          </View>

          <View style={s.totRow} wrap={false}>
            <View style={s.totNote}>
              {d.notes.map((n, i) => (
                <View key={n.label} style={{ marginTop: i ? 12 : 0 }}>
                  <Text style={[s.lbl, { marginBottom: 3.75 }]}>{n.label}</Text>
                  <Text style={n.strong ? { color: INK, fontWeight: 700, letterSpacing: 0.15 } : undefined}>{n.text}</Text>
                </View>
              ))}
            </View>
            {d.prices && (
              <View style={s.totals}>
                {d.totals.map((t, i) => {
                  const after = d.totals.findIndex((x) => x.kind === 'grand') < i;
                  const style = [s.totLine, t.kind === 'grand' ? s.grand : t.kind === 'due' ? s.due : after ? { fontSize: 10.9 } : {}];
                  const lab = t.kind ? { color: INK } : s.muted;
                  return (
                    <View key={t.label} style={style}>
                      <Text style={lab}>{t.label}</Text>
                      <Text>{t.value}</Text>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {d.pay && (
            <View style={s.payFoot} wrap={false}>
              <View style={s.payCols}>
                <View style={{ flex: 1.35, marginRight: 25.5 }}>
                  <Text
                    style={[
                      s.lbl,
                      {
                        fontSize: 7.9,
                        fontWeight: 400,
                        color: INK_2,
                        marginBottom: 3.75,
                      },
                    ]}
                  >
                    How to pay — Cash / Cheque &amp; Telegraphic Transfer
                  </Text>
                  {d.pay.grid.map(([k, v]) => (
                    <View key={k} style={s.row}>
                      <Text style={s.payKey}>{k}</Text>
                      <Text style={s.payVal}>{v}</Text>
                    </View>
                  ))}
                </View>
                <View style={{ flex: 1, marginRight: 25.5 }}>
                  <Text
                    style={[
                      s.lbl,
                      {
                        fontSize: 7.9,
                        fontWeight: 400,
                        color: INK_2,
                        marginBottom: 3.75,
                      },
                    ]}
                  >
                    Bank
                  </Text>
                  {d.pay.bank.map((l, i) => (
                    <Text key={i}>{l}</Text>
                  ))}
                </View>
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      s.lbl,
                      {
                        fontSize: 7.9,
                        fontWeight: 400,
                        color: INK_2,
                        marginBottom: 3.75,
                      },
                    ]}
                  >
                    Contact
                  </Text>
                  {d.pay.contact.map((l, i) => (
                    <Text key={i}>{l}</Text>
                  ))}
                </View>
              </View>
              {d.pay.fees && <Text style={{ marginTop: 7.5, color: MUTED }}>{boldMoney(d.pay.fees)}</Text>}
            </View>
          )}
        </View>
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
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${name}"`,
      'Cache-Control': 'no-store',
    },
  });
}
