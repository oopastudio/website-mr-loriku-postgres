import { FavoritesList } from '@/components/saved/FavoritesList.client';
import { getCustomerSession } from '@/lib/auth/customer';
import { themeSettings } from '@/lib/theme';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Favorites', robots: { index: false } };

// Products saved with the heart buttons. Replaces the theme's /search?view=saved page.
export default async function FavoritesPage() {
  const signedIn = !!(await getCustomerSession()); // no "Sign in" prompt for someone already signed in (QA loop 2026-12-03, L1 S-14)
  const waNumber = String(themeSettings().ml_whatsapp || '67074077799').replace(/[+ ]/g, '');
  return (
    <div className="ml-sec ml-fav">
      <div className="ml-wrap">
        <h1 className="ml-title ml-fav__title">Favorites</h1>
        <FavoritesList waNumber={waNumber} signedIn={signedIn} />
      </div>
    </div>
  );
}
