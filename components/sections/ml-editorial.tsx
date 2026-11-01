import { cx, resolveLink, settingImage } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';
import { ShopImg } from './ml-home-shared';

// Port of sections/ml-editorial.liquid: alternating split rows (image one side, heading, text and a
// button on the other). Its inline <style> is in app/styles/theme-inline.css.
export default function MlEditorial({ section }: SectionProps) {
  const s = section.settings ?? {};
  return (
    <div className={cx('ml-sec ml-ed-sec', s.tint && 'ml-tint')}>
      <div className="ml-wrap ml-ed">
        {s.heading ? <h2 className="ml-title ml-ed__heading">{s.heading}</h2> : null}
        {blocksOf(section).map((block, i) => {
          const b = block.settings ?? {};
          const image = settingImage(b.image);
          return (
            <div key={block.id} className={cx('ml-ed__row', i % 2 === 1 && 'ml-ed__row--flip')}>
              <div className="ml-ed__media">
                {image ? <ShopImg src={image} max={1600} sizes="(min-width: 750px) 50vw, 100vw" alt="" /> : null}
              </div>
              <div className="ml-ed__body">
                <h3 className="ml-ed__title">{b.title}</h3>
                {b.text ? <div className="ml-ed__text" dangerouslySetInnerHTML={{ __html: b.text }} /> : null}
                {b.button ? (
                  <a className="ml-btn" href={resolveLink(b.link)}>
                    {b.button}
                  </a>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
