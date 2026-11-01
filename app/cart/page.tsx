import { TemplatePage } from '@/components/TemplatePage';

export const metadata = { title: 'Your cart' };

export default function CartPage() {
  return <TemplatePage type="cart" context={{ path: '/cart', searchParams: {} }} />;
}
