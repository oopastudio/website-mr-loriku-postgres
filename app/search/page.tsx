import { redirect } from 'next/navigation';
import { TemplatePage } from '@/components/TemplatePage';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export const metadata = { title: 'Search' };

// ?view=saved renders templates/search.saved.json, like Shopify's alternate template views.
export default async function SearchPage({ searchParams }: Props) {
  const sp = await searchParams;
  const q = typeof sp.q === 'string' ? sp.q : '';
  const view = typeof sp.view === 'string' ? sp.view : null;
  if (view === 'saved') redirect('/favorites'); // the theme's saved-items page moved to /favorites
  return <TemplatePage type="search" suffix={view} context={{ path: '/search', searchParams: sp, searchTerms: q }} />;
}
