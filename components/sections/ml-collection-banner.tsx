import type { CSSProperties, ReactNode } from 'react';
import type { SectionProps } from './registry';
import { blocksOf } from '@/lib/theme';
import { assetUrl, imageUrl, srcSet, stripHtml, truncateWords } from '@/lib/format';
import { shopImage } from './content-helpers';

// sections/ml-collection-banner.liquid: full-width banner with the collection title and tagline.
// A "banner" block applies to its own collection, or to any collection whose handle contains one of
// its keywords (blocks checked in order); otherwise the default banner is used.

export default function MlCollectionBanner({ section, context }: SectionProps) {
  const s = section.settings ?? {};
  const collection = context.collection;
  const handle = collection?.handle ?? '';
  const blocks = blocksOf(section);

  let match = blocks.find((b) => b.settings?.collection && b.settings.collection === handle);
  if (!match && handle) {
    match = blocks.find((b) =>
      String(b.settings?.keywords ?? '')
        .toLowerCase()
        .split(',')
        .map((w) => w.trim())
        .some((kw) => kw && handle.includes(kw)),
    );
  }

  let image: string = match ? match.settings?.image : s.default_image;
  const asset = String((match ? match.settings?.asset : s.default_asset) ?? '').trim();
  const tagline = match ? match.settings?.tagline || s.default_tagline : s.default_tagline;
  const focus = (match ? match.settings?.focus : s.default_focus) || 'right';
  let collectionImage: { src: string; width: number; height: number } | null = null;
  if (!match && !image && !asset && collection?.image) collectionImage = { src: collection.image.src, width: collection.image.width || 2400, height: collection.image.height || 1030 };
  const picked = image ? shopImage(image) : null;
  if (image && !picked) image = '';
  const hasImage = !!(image || asset || collectionImage);
  const title = collection?.title ?? '';
  const sizes = '100vw';

  let img: ReactNode = null;
  if (picked) {
    img = <img className="ml-cbanner__img" src={picked.src} width={picked.width} height={picked.height} alt="" sizes={sizes} loading="eager" fetchPriority="high" />;
  } else if (collectionImage) {
    img = (
      <img
        className="ml-cbanner__img"
        src={imageUrl(collectionImage.src, 2400)}
        srcSet={srcSet(collectionImage.src, [800, 1200, 1600, 2400])}
        width={Math.min(2400, collectionImage.width)}
        height={Math.round((Math.min(2400, collectionImage.width) * collectionImage.height) / collectionImage.width)}
        alt=""
        sizes={sizes}
        loading="eager"
        fetchPriority="high"
      />
    );
  } else if (asset) {
    const large = assetUrl(`${asset}-2400.jpg`);
    const small = assetUrl(`${asset}-1200.jpg`);
    img = <img className="ml-cbanner__img" src={large} srcSet={`${small} 1200w, ${large} 2400w`} sizes={sizes} width={2400} height={1030} alt="" fetchPriority="high" />;
  }

  const description = s.show_description && collection?.description ? stripHtml(collection.description) : '';

  return (
    <div className={`ml-cbanner ml-sec ml-cbanner--${s.height ?? 'medium'}`} style={{ '--ml-cbanner-focus': focus, '--ml-accent': s.accent } as CSSProperties}>
      <div className={`ml-cbanner__frame${hasImage ? '' : ' ml-cbanner__frame--plain'}`}>
        {img}
        <div className="ml-cbanner__text">
          <h1 className={`ml-cbanner__title${s.show_accent ? ' ml-cbanner__title--accent' : ''}`}>{title}</h1>
          {tagline && <p className="ml-cbanner__tagline">{tagline}</p>}
        </div>
      </div>
      <div className="ml-wrap">{description && <p className="ml-cbanner__desc">{truncateWords(description, Number(s.description_words ?? 40))}</p>}</div>
    </div>
  );
}
