import { collectionProducts } from '@/lib/catalog';
import { assetUrl, handleize, imageUrl, money, settingImage, resolveLink, srcSet, priceText } from '@/lib/format';
import type { Product } from '@/lib/types';
import type { SectionProps } from './registry';
import { MlPromoPopupClient, type PromoItem } from './ml-promo-popup.client';

// Port of sections/ml-promo-popup.liquid: sale popup shown when someone first opens the site.
// The products (in stock, priced below compare-at, split men's / women's by title, up to 8 each)
// are picked here on the server; the client shows 2 + 2 at random each time it opens.

function genderOf(title: string): 'men' | 'women' | '' {
  const words = title.toLowerCase().replace(/['’]/g, '').split(' ');
  if (words.some((w) => ['women', 'womens', 'ladies', 'lady'].includes(w))) return 'women';
  if (words.some((w) => ['men', 'mens'].includes(w))) return 'men';
  return '';
}

// Liquid's product.price / product.compare_at_price (the lowest of the variants)
function prices(p: Product) {
  const set = p.variants.map((v) => parseFloat(v.price)).filter((n) => n > 0); // $0 = price not set
  const price = set.length ? Math.min(...set) : 0;
  if (!price) return { price, compare: 0 };
  const compares = p.variants.map((v) => (v.compare_at_price ? parseFloat(v.compare_at_price) : NaN)).filter((n) => !isNaN(n));
  const compare = compares.length ? Math.min(...compares) : 0;
  return { price, compare };
}

function onSaleProducts(handle: string): PromoItem[] {
  const out: PromoItem[] = [];
  let men = 0;
  let women = 0;
  for (const p of collectionProducts(handle)) {
    if (!p.variants.some((v) => v.available)) continue;
    const { price, compare } = prices(p);
    if (!compare || !(compare > price)) continue;
    const gender = genderOf(p.title);
    if (gender === 'men' && men < 8) men++;
    else if (gender === 'women' && women < 8) women++;
    else continue;
    const img = p.images[0];
    out.push({
      id: p.id,
      gender,
      url: `/products/${p.handle}`,
      title: p.title,
      price: priceText(price),
      compare: money(compare),
      image: img
        ? {
            src: imageUrl(img.src, 300),
            srcSet: srcSet(img.src, [150, 300]),
            width: 300,
            height: img.width ? Math.round((300 * img.height) / img.width) : undefined,
            alt: img.alt || p.title,
          }
        : null,
    });
    if (men >= 8 && women >= 8) break;
  }
  return out;
}

export default function MlPromoPopup({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  if (!s.enabled || context.template === 'cart' || context.template === 'password') return null;

  const items = s.collection ? onSaleProducts(String(s.collection)) : [];
  const image = settingImage(s.image);

  return (
    <MlPromoPopupClient
      sectionId={section.id}
      storageKey={handleize(`ml-promo-${s.campaign ?? ''}`)}
      delay={Number(s.delay ?? 0)}
      days={Number(s.days ?? 0)}
      eyebrow={s.eyebrow}
      heading={s.heading}
      text={s.text}
      buttonLabel={s.button_label}
      buttonLink={resolveLink(s.button_link) || '/collections/all'}
      dismissLabel={s.dismiss_label}
      items={items}
      fallbackImage={
        items.length === 0
          ? image
            ? { src: image, width: 1200, height: undefined }
            : { src: assetUrl('ml-banner-all-products-1200.jpg'), width: 1200, height: 515 }
          : null
      }
    />
  );
}
