import { TemplatePage } from '@/components/TemplatePage';

// Cached page (ISR), rebuilt after catalogue changes (lib/catalog-changes.ts) and at least once a minute.
export const revalidate = 60;

// The header's hidden page heading, here rather than in the shared header so the layout doesn't need the path.
const HEADING = 'Mr. Loriku: uniforms, workwear and PPE in Dili, Timor-Leste';
const origin = () => (process.env.SITE_URL ?? 'https://mrloriku.com').replace(/\/$/, '');
// The site search for Google (was in the header, home page only)
const website = () => ({
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'Mr. Loriku',
  url: `${origin()}/`,
  potentialAction: {
    '@type': 'SearchAction',
    target: `${origin()}/search?q={search_term_string}`,
    'query-input': 'required name=search_term_string',
  },
});

export default function Home() {
  return (
    <>
      <h1 className="visually-hidden">{HEADING}</h1>
      <TemplatePage type="index" context={{ path: '/', searchParams: {} }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(website()) }} />
    </>
  );
}
