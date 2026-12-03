import type { SectionProps } from './registry';
import { themeSettings } from '@/lib/theme';
import SavedList from './ml-saved.client';

// Port of sections/ml-saved.liquid: saved items page (/search?view=saved). Lists the products
// saved with the heart buttons; the list lives in this browser only (components/saved/saved-store.ts).
export default function MlSaved({ section }: SectionProps) {
  const s = section.settings ?? {};
  const heading = s.heading ?? 'Saved items';
  const intro = s.intro ?? 'Sign in to keep them on every device. Send the list to us on WhatsApp for a quote.';
  const empty = s.empty ?? 'Nothing saved yet. Tap the heart on any product to keep it here.';
  const waNumber = String(themeSettings().ml_whatsapp || '67074077799').replace(/\+/g, '').replace(/ /g, '');

  return (
    <>
      <div className="ml-sec">
        <div className="ml-wrap">
          <h1 className="ml-title ml-saved__title">{heading}</h1>
          <p className="ml-saved__intro">{intro}</p>
          <SavedList waNumber={waNumber} empty={empty} />
        </div>
      </div>
      <style>{`
  .ml-saved__title { margin: 0 0 8px; }
  .ml-saved__intro { margin: 0; color: #555; }
  .ml-saved__wa { margin: 16px 0 var(--ml-head-gap, 28px); }
  .ml-saved__wa[hidden] { display: none; }
  .ml-saved__grid { margin-top: var(--ml-head-gap, 28px) !important; }
  .ml-saved__grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 40px 24px; margin: 0; padding: 0; }
  @media (max-width: 749px) { .ml-saved__grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 28px 12px; } }
  .ml-saved__item { position: relative; }
  .ml-saved__item a { display: block; color: #111; text-decoration: none; }
  .ml-saved__img { display: block; aspect-ratio: 4 / 5; overflow: hidden; border-radius: var(--ml-radius, 12px); background: #f5f5f7; }
  .ml-saved__img img { width: 100%; height: 100%; object-fit: contain; }
  .ml-saved__name { display: block; margin-top: 10px; font-size: 0.9375rem; line-height: 1.35; }
  .ml-saved__price { display: block; margin-top: 4px; font-weight: 600; }
  .ml-saved__empty p { color: #555; }
`}</style>
    </>
  );
}
