import { FavoritesList } from '@/components/saved/FavoritesList.client';
import { themeSettings } from '@/lib/theme';

export const metadata = { title: 'Favorites', robots: { index: false } };

// Products saved with the heart buttons. Replaces the theme's /search?view=saved page.
export default function FavoritesPage() {
  const waNumber = String(themeSettings().ml_whatsapp || '67074077799').replace(/[+ ]/g, '');
  return (
    <div className="ml-sec ml-fav">
      <div className="ml-wrap">
        <h1 className="ml-title ml-fav__title">Favorites</h1>
        <FavoritesList waNumber={waNumber} />
      </div>
    </div>
  );
}
