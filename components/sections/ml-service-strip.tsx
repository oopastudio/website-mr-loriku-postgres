import { resolveLink } from '@/lib/format';
import { blocksOf } from '@/lib/theme';
import type { SectionProps } from './registry';

// Port of sections/ml-service-strip.liquid: four-column service strip above the footer
// (icon, short title, one or two lines). Its <style> block is already in app/styles/theme-inline.css.

function Icon({ name }: { name: string }) {
  switch (name) {
    case 'returns':
      return (
        <svg viewBox="0 0 24 24">
          <path d="M4 9h11a5 5 0 0 1 0 10H8" />
          <path d="m8 5-4 4 4 4" />
        </svg>
      );
    case 'pickup':
      return (
        <svg viewBox="0 0 24 24">
          <path d="M4 9 5.5 4h13L20 9" />
          <path d="M4 9h16v2a3 3 0 0 1-5.3 2A3 3 0 0 1 12 14a3 3 0 0 1-2.7-1A3 3 0 0 1 4 11Z" />
          <path d="M5 14v6h14v-6" />
          <path d="M10 20v-4h4v4" />
        </svg>
      );
    case 'business':
      return (
        <svg viewBox="0 0 24 24">
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2" />
          <path d="M3 13h18" />
        </svg>
      );
    case 'whatsapp':
      return (
        <svg viewBox="0 0 24 24">
          <path d="M4 20l1.3-4A8 8 0 1 1 8 18.7Z" />
          <path d="M9 9.5c0 3 2.5 5.5 5.5 5.5l1-1.5-2-1-1 .8a4 4 0 0 1-1.8-1.8l.8-1-1-2Z" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24">
          <path d="M3 7h11v9H3Z" />
          <path d="M14 10h4l3 3v3h-7" />
          <circle cx="7" cy="18" r="2" />
          <circle cx="17" cy="18" r="2" />
        </svg>
      );
  }
}

export default function MlServiceStrip({ section }: SectionProps) {
  return (
    <div className="ml-ss">
      <ul className="ml-wrap ml-ss__grid list-unstyled" role="list">
        {blocksOf(section).map((block) => {
          const b = block.settings ?? {};
          const link = resolveLink(b.link);
          return (
            <li key={block.id} className="ml-ss__item">
              <span className="ml-ss__icon" aria-hidden="true">
                <Icon name={b.icon} />
              </span>
              <span className="ml-ss__text">
                {link ? (
                  <a className="ml-ss__title" href={link}>
                    {b.title}
                  </a>
                ) : (
                  <span className="ml-ss__title">{b.title}</span>
                )}
                <span className="ml-ss__line">{b.text}</span>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
