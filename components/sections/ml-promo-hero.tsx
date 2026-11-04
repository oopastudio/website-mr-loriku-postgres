import { resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';
import MlPromoHeroClient, { type PromoSlide } from './ml-promo-hero.client';

// Text-only homepage banner that rotates through promotions: a sale, stock on the way, featured ranges,
// bulk orders. No images yet; each slide is a colour block with a big figure on the right (desktop).
// Section settings: interval (seconds), first_heading_h1. Blocks: slide { tab, tone, title, text, figure,
// button_label, link }. Tones: sale (red), ink (near black), light (grey), accent (brand orange).
export default function MlPromoHero({ section }: SectionProps) {
  const s = section.settings ?? {};
  const slides: PromoSlide[] = blocksOf(section)
    .filter((b) => b.settings?.title)
    .map((block) => {
      const b = block.settings ?? {};
      return {
        id: block.id,
        tab: b.tab || b.title,
        tone: ['sale', 'ink', 'light', 'accent'].includes(b.tone) ? b.tone : 'ink',
        title: b.title,
        text: b.text || '',
        figure: b.figure || '',
        buttonLabel: b.button_label || '',
        link: resolveLink(b.link) || '/collections/all',
      };
    });
  if (!slides.length) return null;
  return <MlPromoHeroClient slides={slides} interval={Number(s.interval) || 7} firstHeadingH1={!!s.first_heading_h1} label={s.label || 'Promotions'} />;
}
