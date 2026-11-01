import { themeSettings } from '@/lib/theme';
import type { SectionProps } from './registry';
import { MainCartClient } from './main-cart.client';

// Horizon sections/main-cart.liquid (cart title, cart products, summary). The cart lives in lib/cart.tsx
// (client), so the section's markup is rendered by main-cart.client.tsx from useCart().

export default function MainCart({ section }: SectionProps) {
  const blocks = section.blocks ?? {};
  const ts = themeSettings();
  return (
    <MainCartClient
      sectionId={section.id}
      settings={section.settings ?? {}}
      title={blocks['cart-page-title']?.settings ?? {}}
      items={blocks['cart-page-items']?.settings ?? {}}
      summary={blocks['cart-page-summary']?.settings ?? {}}
      showNote={!!ts.show_cart_note}
      noteOpen={!!ts.cart_note_open_by_default}
      showDiscount={!!ts.show_add_discount_code}
    />
  );
}
