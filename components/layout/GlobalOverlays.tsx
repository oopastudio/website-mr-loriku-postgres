import { headers } from 'next/headers';
import { themeSettings } from '@/lib/theme';
import { catalogue } from './catalogue';
import { CartDrawer } from './CartDrawer';
import { FavoritesDrawer } from './FavoritesDrawer';
import { MlSearch } from './MlSearch';
import { SavedItems } from './SavedItems';
import { YourPrices } from './YourPrices';

// Overlays rendered once after the page, like the end of layout/theme.liquid:
// cart drawer (snippets/cart-drawer.liquid), WhatsApp button + saved items (snippets/ml-commerce.liquid),
// search panel (snippets/ml-search.liquid). Shopify-only pieces (chat drawer / Inbox, the theme's own
// search-modal that ml-search replaces, quick-add modal) are not ported here.

const POPULAR = 'Hi-vis vest,Safety boots,Polo shirt,Scrubs,Work pants,Hard hat,Gloves,Coveralls'.split(',');
const BRANDS =
  'KingGee,Hard Yakka,Steel Blue,Bisley,Ritemate,Portwest,ProChoice,Maxisafe,Biz Collection,Biz Corporate,Biz Care,Syzmik,Bolle Safety,3M,MSA,Magnum,MediQ,Chef Works,5.11 Tactical,Altama,CAT'.split(
    ',',
  );

// Defaults from config/settings_schema.json (Theme settings > Mr. Loriku)
const WA_DEFAULT = '67074077799';
const WA_MESSAGE_DEFAULT = 'Hi Mr. Loriku, I have a question about';

export async function GlobalOverlays() {
  const s = themeSettings();
  const path = (await headers()).get('x-pathname') ?? '/';
  const isProduct = path.startsWith('/products/');

  const wa = String(s.ml_whatsapp || WA_DEFAULT).replace(/\+/g, '').replace(/ /g, '');
  const waText = new URLSearchParams({ text: String(s.ml_whatsapp_message || WA_MESSAGE_DEFAULT) }).toString();
  const showWa = s.ml_whatsapp_button !== false;
  const categories = catalogue().tops.map((t) => ({ title: t.title, link: t.link }));

  return (
    <>
      {/* Always mounted so it survives in-place navigation; it hides itself on /cart. */}
      {s.cart_type === 'drawer' ? <CartDrawer /> : null}
      {showWa ? (
        <a
          className={isProduct ? 'ml-wa ml-wa--raised' : 'ml-wa'}
          href={`https://wa.me/${wa}?${waText}`}
          target="_blank"
          rel="noopener"
          aria-label="Chat with us on WhatsApp"
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3a.4.4 0 0 0 0-.4l-.8-1.9c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.1 5.1 0 0 0 1.1 2.7 11.7 11.7 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .1-1.3c0-.1-.2-.2-.4-.3Z" />
          </svg>
          <span className="ml-wa__label">Chat</span>
        </a>
      ) : null}
      <SavedItems />
      <FavoritesDrawer />
      <YourPrices />
      <MlSearch brands={BRANDS} categories={categories} popular={POPULAR} />
    </>
  );
}
