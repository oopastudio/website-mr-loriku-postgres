import { assetUrl, resolveLink, settingImage } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';
import MlBillboardsClient, { type BillboardSlide } from './ml-billboards.client';

// Port of sections/ml-billboards.liquid: full-width homepage slideshow, one billboard per category.
// Images: the slide's own image, or a theme asset (asset "x" -> x-1200.jpg, x-2400.jpg and, with
// "4K version" ticked, x-3840.jpg). Phones get at most the 2400 px file. Behaviour lives in the client part.
export default function MlBillboards({ section }: SectionProps) {
  const s = section.settings ?? {};
  const blocks = blocksOf(section);
  if (blocks.length === 0) return null;

  const slides: BillboardSlide[] = blocks.map((block) => {
    const b = block.settings ?? {};
    let src1200 = '';
    let src2400 = '';
    let src3840 = '';
    const image = settingImage(b.image);
    if (image) {
      // Local shop images are not resized, so every width points at the same file
      src1200 = src2400 = src3840 = image;
    } else if (b.asset && String(b.asset).trim()) {
      const base = String(b.asset).trim();
      src1200 = assetUrl(`${base}-1200.jpg`);
      src2400 = assetUrl(`${base}-2400.jpg`);
      if (b.asset_4k) src3840 = assetUrl(`${base}-3840.jpg`);
    }
    const srcsetPhone = `${src1200} 1200w, ${src2400} 2400w`;
    const srcset = src3840 ? `${srcsetPhone}, ${src3840} 3840w` : srcsetPhone;
    return {
      id: block.id,
      tone: b.tone || 'light',
      focus: b.mobile_focus ?? 70,
      label: b.label || '',
      title: b.title || '',
      text: b.text || '',
      buttonLabel: b.button_label || '',
      link: resolveLink(b.link) || '/collections/all',
      src1200,
      src2400,
      srcset,
      srcsetPhone,
      alt: '',
    };
  });

  return (
    <MlBillboardsClient
      label={s.label || ''}
      interval={s.interval ?? 6}
      quoteLabel={s.quote_label || ''}
      quoteLink={resolveLink(s.quote_link) || '/pages/request-for-quote'}
      firstHeadingH1={!!s.first_heading_h1}
      slides={slides}
    />
  );
}
