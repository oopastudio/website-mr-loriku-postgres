import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GARMENT_WIDTH_CM, placementCm, spotAreaCm, isPng, looksLikePng, sizeCm, sizeFraction, sizeWords } from '@/lib/embroidery-shared';

// Han, 3 Dec 2026: logos are PNG only (checked by the file's bytes), and the preview shows each logo at its real
// size as a share of the garment's width.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);

// Uploads in these tests go to a temporary folder, not the project's storage
const dir = mkdtempSync(join(tmpdir(), 'emb-logos-'));
let POST: (req: Request) => Promise<Response>;
beforeAll(async () => {
  process.env.EMBROIDERY_LOGO_DIR = dir;
  ({ POST } = await import('@/app/api/embroidery/upload/route'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('PNG-only logo upload', () => {
  it('reads the magic bytes', () => {
    expect(isPng(PNG)).toBe(true);
    expect(isPng(JPEG)).toBe(false);
    expect(isPng(PNG.slice(0, 7))).toBe(false); // too short
    expect(isPng(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x00]))).toBe(false); // older "‰PNG" check let this through
  });

  it('checks the name and type in the browser', () => {
    expect(looksLikePng({ name: 'logo.PNG', type: 'image/png' })).toBe(true);
    expect(looksLikePng({ name: 'logo.png', type: '' })).toBe(true);
    expect(looksLikePng({ name: 'logo.jpg', type: 'image/jpeg' })).toBe(false);
    expect(looksLikePng({ name: 'logo.png', type: 'image/jpeg' })).toBe(false);
  });

  const post = (bytes: Uint8Array, name: string) => {
    const body = new FormData();
    body.set('logo', new File([bytes as BlobPart], name, { type: 'image/png' }));
    return POST(new Request('http://localhost/api/embroidery/upload', { method: 'POST', body, headers: { 'x-forwarded-for': `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } }));
  };

  it('refuses a JPEG renamed .png and sent as image/png', async () => {
    const r = await post(JPEG, 'logo.png');
    expect(r.status).toBe(422);
    expect((await r.json()).error).toBe('Upload your logo as a PNG file. A PNG with a transparent background works best.');
    expect(readdirSync(dir)).toEqual([]); // nothing saved
  });

  it('accepts a real PNG', async () => {
    const r = await post(PNG, 'logo.png');
    const d = await r.json();
    expect(d.ok).toBe(true);
    expect(d.url).toMatch(/^\/admin\/customisation\/logo\/[0-9a-f-]{36}\.png$/);
    expect(readdirSync(dir)).toHaveLength(1);
  });
});

describe('logo size on the preview', () => {
  it('knows the width of each size', () => {
    expect(sizeCm('Small logo')).toBe(8.5); // the website: "approximately 80-90mm wide"
    expect(sizeCm('Large logo')).toBe(20);
    expect(sizeCm('Large, detailed logo')).toBe(20);
    expect(sizeCm('Name or short text')).toBe(8.5); // the website's "80-90mm" option
    expect(sizeCm('Company name')).toBe(8.5); // names and company names aren't sized differently (Han, 3 Dec 2026)
    expect(sizeWords('Large, detailed logo')).toBe('Large, detailed');
  });

  it('gives the share of the garment width', () => {
    expect(sizeFraction(7, 'shirt')).toBeCloseTo(0.14); // Han's example: 7 cm on a 50 cm chest
    expect(sizeFraction(20, 'shirt')).toBeCloseTo(0.4);
    expect(sizeFraction(7, null)).toBeCloseTo(0.14); // store items are shirts
    expect(sizeFraction(7, 'jacket')).toBeCloseTo(7 / GARMENT_WIDTH_CM.jacket);
    expect(sizeFraction(7, 'cap')).toBeCloseTo(0.35);
    expect(sizeFraction(30, 'cap')).toBe(1); // never wider than the garment
    expect(sizeFraction(7, 'unknown')).toBeCloseTo(0.14);
    expect(sizeFraction(0, 'shirt')).toBe(0);
  });
});

// (Han, 3 Dec 2026: logos must look real) a size is stitched no wider than its spot allows
describe('placementCm', () => {
  it('caps each spot at a realistic width', () => {
    expect(placementCm(20, 'Left chest', 'shirt')).toBe(10);
    expect(placementCm(7, 'Left chest', 'shirt')).toBe(7);
    expect(placementCm(20, 'Back', 'shirt')).toBe(20);
    expect(placementCm(20, 'Left arm', null)).toBe(8);
    expect(placementCm(20, 'Back of neck', 'shirt')).toBe(8);
    expect(placementCm(20, 'Front', 'cap')).toBe(12);
  });
});

// (Han, 3 Dec 2026) Text of any kind stays inside its spot's area
describe('spotAreaCm', () => {
  it('is the spot limit, a little inside it', () => {
    expect(spotAreaCm('Left chest', 'shirt')).toBeCloseTo(8.5);
    expect(spotAreaCm('Back', 'shirt')).toBeCloseTo(23.8);
    expect(spotAreaCm('Front', 'cap')).toBeCloseTo(10.2);
  });
});
