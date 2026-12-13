import { TemplatePage } from '@/components/TemplatePage';

export const metadata = { title: 'Collections' };
// Cached page (ISR), rebuilt after catalogue changes (lib/catalog-changes.ts) and at least once a minute.
export const revalidate = 60;

export default function CollectionsPage() {
  return <TemplatePage type="list-collections" context={{ path: '/collections', searchParams: {} }} />;
}
