import { TemplatePage } from '@/components/TemplatePage';

export default function NotFound() {
  return <TemplatePage type="404" context={{ path: '', searchParams: {} }} />;
}
