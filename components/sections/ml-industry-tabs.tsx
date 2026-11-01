import { cx, srcSet } from '@/lib/format';
import type { SectionProps } from './registry';
import { INDUSTRIES, KITS, industryUrl } from './ml-industries';
import { localImageSize, publicFileExists } from './ml-home-shared';
import MlIndustryTabsClient, { type IndustryPanel } from './ml-industry-tabs.client';

// Port of sections/ml-industry-tabs.liquid: centred heading and intro, a tab per industry, one panel each
// with the industry photo, intro, suggested kit links and a button. Tabs are a client component (was <ml-tabs>).
// Its inline <style> is in app/styles/theme-inline.css.
//
// Industry photos are Shopify Files, copied into public/shop-images.

const CDN = '/shop-images/';

function industryImage(file: string): IndustryPanel['image'] {
  if (!file) return null;
  const local = `/shop-images/${file}`;
  if (publicFileExists(local)) {
    const size = localImageSize(local);
    const w = size ? Math.min(1600, size.width) : 1600;
    return { src: local, width: w, height: size ? Math.round((w * size.height) / size.width) : undefined };
  }
  const src = `${CDN}${file}`;
  return {
    src: `${src}?width=1600`,
    srcSet: srcSet(src, [600, 900, 1200, 1600]),
    width: 1600,
    // The industry banners are 16:8.93 (3840 x 2143) on the store
    height: 893,
  };
}

export default function MlIndustryTabs({ section }: SectionProps) {
  const s = section.settings ?? {};
  const uid = `mlit-${section.id}`;
  const panels: IndustryPanel[] = INDUSTRIES.map((i) => ({
    key: i.key,
    title: i.title,
    intro: i.intro,
    url: industryUrl(i),
    image: industryImage(i.image),
    // Liquid prints `kc.url | default: '/collections/' | append: handle`, which doubles the handle when the
    // collection exists (/collections/hi-vishi-vis); the intended link is /collections/<handle>.
    kit: KITS.filter((k) => k.industry === i.key).map((k) => ({ title: k.title, url: `/collections/${k.collection}` })),
  }));

  return (
    <div className={cx('ml-sec ml-it-sec', s.tint && 'ml-tint')}>
      <div className="ml-wrap">
        <div className="ml-it__head">
          {s.heading ? <h2 className="ml-title">{s.heading}</h2> : null}
          {s.intro ? <p className="ml-it__intro">{s.intro}</p> : null}
        </div>
        <MlIndustryTabsClient uid={uid} label={s.heading || 'Industries'} button={s.button || 'See the kit'} panels={panels} />
      </div>
    </div>
  );
}
