import { resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';
import MlPromoHeroClient, { type PromoSlide } from './ml-promo-hero.client';

// Homepage banner that slides through promotions: a sale, stock on the way, featured ranges, bulk orders.
// A slide is either a colour block with a big figure on the right (desktop), or a full-width photo with
// the copy on a quiet area of it (no gradient). Section settings: interval (seconds), first_heading_h1.
// Blocks: slide { tab, tone, title, text, figure, button_label, link, image, image_mobile, image_position,
// image_position_mobile, ink, ink_mobile }. Tones: sale (red), ink (near black), light (grey), accent (brand orange); with an
// image the tone is only the colour shown while it loads. image_mobile is the phone source (4:5, subject
// low, top empty); image_position / image_position_mobile are CSS object-position values. Desktop photos
// have a wide empty left side (subject in the right half) so the default, center, keeps the copy clear from
// 768px to wide screens. ink / ink_mobile: light (white text) or
// dark (black text), chosen per photo so the copy stays readable.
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
        image: b.image || '',
        imageMobile: b.image_mobile || '',
        imagePosition: b.image_position || '',
        imagePositionMobile: b.image_position_mobile || '',
        ink: b.ink === 'dark' ? 'dark' : 'light',
        inkMobile: b.ink_mobile === 'dark' || b.ink_mobile === 'light' ? b.ink_mobile : b.ink === 'dark' ? 'dark' : 'light',
      };
    });
  if (!slides.length) return null;
  return <MlPromoHeroClient slides={slides} interval={Number(s.interval) || 7} firstHeadingH1={!!s.first_heading_h1} label={s.label || 'Promotions'} />;
}
