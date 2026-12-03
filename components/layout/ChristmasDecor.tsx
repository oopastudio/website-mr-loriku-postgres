// Christmas decor (Han, 2 Dec 2026): a photo-real Santa hat on the logo. The pine branch and baubles on
// home sections are CSS (app/styles/app.css, `.ml-xmas`). Images in public/decor, generated cut-outs.
// Shown 1 Dec to 6 Jan by lib/seasonal.ts; decorative only, so hidden from screen readers.

export function SantaHat() {
  return <img className="ml-xmas-hat" src="/decor/hat.webp" alt="" width={240} height={245} aria-hidden="true" decoding="async" />;
}
