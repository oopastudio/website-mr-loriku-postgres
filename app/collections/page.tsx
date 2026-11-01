import { TemplatePage } from '@/components/TemplatePage';

export const metadata = { title: 'Collections' };

export default function CollectionsPage() {
  return <TemplatePage type="list-collections" context={{ path: '/collections', searchParams: {} }} />;
}
