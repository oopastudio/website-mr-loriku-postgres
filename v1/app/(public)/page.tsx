import { TemplatePage } from '@/components/TemplatePage';

export default function Home() {
  return <TemplatePage type="index" context={{ path: '/', searchParams: {} }} />;
}
