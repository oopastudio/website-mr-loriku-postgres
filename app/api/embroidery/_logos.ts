import 'server-only';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

// Logos customers upload in the embroidery order flow (Han, 3 Dec 2026). Like the quote photos there is no
// object storage yet: files sit on the server's disk outside public/ (EMBROIDERY_LOGO_DIR, default
// storage/embroidery-logos) and staff open them at /admin/customisation/logo/<name>. The type comes from the
// file's first bytes, not the browser. PDF is accepted because most logos arrive as PDFs; SVG and AI are not
// (SVG can carry script), so those customers choose "I'll send it" and email the file.

const DIR = process.env.EMBROIDERY_LOGO_DIR || join(process.cwd(), 'storage', 'embroidery-logos');
const NAME = /^[0-9a-f-]{36}\.(jpg|png|webp|gif|heic|pdf)$/;
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', pdf: 'application/pdf' } as const;
export const LOGO_PATH = '/admin/customisation/logo/';
export const LOGO_MAX_BYTES = 15 * 1024 * 1024;

function kind(b: Uint8Array): keyof typeof TYPES | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return 'png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'webp';
  if (ascii(0, 4) === 'GIF8') return 'gif';
  if (ascii(4, 8) === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)$/.test(ascii(8, 12))) return 'heic';
  if (ascii(0, 5) === '%PDF-') return 'pdf';
  return null;
}

/** Saves the logo; returns its staff-only path, or null when the bytes aren't a file type we accept. */
export async function saveLogo(file: File): Promise<string | null> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const ext = kind(bytes);
  if (!ext) return null;
  const name = `${randomUUID()}.${ext}`;
  await mkdir(DIR, { recursive: true });
  await writeFile(join(DIR, name), bytes, { flag: 'wx' });
  return `${LOGO_PATH}${name}`;
}

/** A logo by name, for the staff route. */
export async function readLogo(name: string): Promise<{ bytes: Buffer; type: string } | null> {
  const m = NAME.exec(name);
  if (!m) return null;
  try {
    return { bytes: await readFile(join(DIR, name)), type: TYPES[m[1] as keyof typeof TYPES] };
  } catch {
    return null;
  }
}

/** Whether a value the browser sent back is one of our logo paths. */
export const isLogoPath = (v: string) => v.startsWith(LOGO_PATH) && NAME.test(v.slice(LOGO_PATH.length));
