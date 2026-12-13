import { TemplatePage } from '@/components/TemplatePage';

export const metadata = { title: 'Your cart' };
// Per visitor: rendered on each request, never cached (the shop layout no longer makes every page dynamic).
export const dynamic = 'force-dynamic';

export default function CartPage() {
  return <TemplatePage type="cart" context={{ path: '/cart', searchParams: {} }} />;
}
