import type { ComponentType } from 'react';
import type { Collection, Page, Product, SectionData } from '@/lib/types';
import Header from './header';
import HeaderAnnouncements from './header-announcements';
import Hero from './hero';
import Main404 from './main-404';
import MainBlog from './main-blog';
import MainBlogPost from './main-blog-post';
import MainCart from './main-cart';
import MainCollection from './main-collection';
import MainCollectionList from './main-collection-list';
import MainPage from './main-page';
import MlBillboards from './ml-billboards';
import MlBrands from './ml-brands';
import MlBreadcrumbs from './ml-breadcrumbs';
import MlCards from './ml-cards';
import MlCategories from './ml-categories';
import MlCertGrid from './ml-cert-grid';
import MlClients from './ml-clients';
import MlCollectionBanner from './ml-collection-banner';
import MlCollectionBanners from './ml-collection-banners';
import MlContact from './ml-contact';
import MlCta from './ml-cta';
import MlDeals from './ml-deals';
import MlEditorial from './ml-editorial';
import MlFeatured from './ml-featured';
import MlFooter from './ml-footer';
import MlIndustry from './ml-industry';
import MlIndustryTabs from './ml-industry-tabs';
import MlLogos from './ml-logos';
import MlNewsletterPopup from './ml-newsletter-popup';
import MlProductRail from './ml-product-rail';
import MlLookbook from './ml-lookbook';
import MlPriceTiles from './ml-price-tiles';
import MlOfferPanels from './ml-offer-panels';
import MlBrandTiles from './ml-brand-tiles';
import MlPromoHero from './ml-promo-hero';
import MlPromoStrip from './ml-promo-strip';
import MlCardGrid from './ml-card-grid';
import MlProductScroller from './ml-product-scroller';
import MlCategoryCarousel from './ml-category-carousel';
import MlPromoPopup from './ml-promo-popup';
import MlQuote from './ml-quote';
import MlRoadmap from './ml-roadmap';
import MlSaved from './ml-saved';
import MlServiceStrip from './ml-service-strip';
import MlStats from './ml-stats';
import MlStory from './ml-story';
import MlSubcategories from './ml-subcategories';
import MlSubnav from './ml-subnav';
import ProductInformation from './product-information';
import ProductList from './product-list';
import ProductRecommendations from './product-recommendations';
import SearchHeader from './search-header';
import SearchResults from './search-results';

/** What a section can know about the page it is on (Liquid's template-level objects). */
export type PageContext = {
  template: string; // e.g. "index", "collection", "page.about"
  path: string; // request.path
  searchParams: Record<string, string | string[] | undefined>;
  product?: Product;
  collection?: Collection;
  page?: Page;
  searchTerms?: string;
  /** A product list that isn't one collection (an industry page): its products, its own URL, and the
      category links for the filter column. main-collection uses it in place of the collection's. */
  listing?: { products: Product[]; path: string; categories?: { title: string; url: string }[] };
};

export type SectionProps = { section: SectionData; context: PageContext };

export const registry: Record<string, ComponentType<SectionProps>> = {
  'header': Header,
  'header-announcements': HeaderAnnouncements,
  'hero': Hero,
  'main-404': Main404,
  'main-blog': MainBlog,
  'main-blog-post': MainBlogPost,
  'main-cart': MainCart,
  'main-collection': MainCollection,
  'main-collection-list': MainCollectionList,
  'main-page': MainPage,
  'ml-billboards': MlBillboards,
  'ml-brands': MlBrands,
  'ml-breadcrumbs': MlBreadcrumbs,
  'ml-cards': MlCards,
  'ml-categories': MlCategories,
  'ml-cert-grid': MlCertGrid,
  'ml-clients': MlClients,
  'ml-collection-banner': MlCollectionBanner,
  'ml-collection-banners': MlCollectionBanners,
  'ml-contact': MlContact,
  'ml-cta': MlCta,
  'ml-deals': MlDeals,
  'ml-editorial': MlEditorial,
  'ml-featured': MlFeatured,
  'ml-footer': MlFooter,
  'ml-industry': MlIndustry,
  'ml-industry-tabs': MlIndustryTabs,
  'ml-logos': MlLogos,
  'ml-newsletter-popup': MlNewsletterPopup,
  'ml-product-rail': MlProductRail,
  'ml-lookbook': MlLookbook,
  'ml-price-tiles': MlPriceTiles,
  'ml-offer-panels': MlOfferPanels,
  'ml-brand-tiles': MlBrandTiles,
  'ml-promo-hero': MlPromoHero,
  'ml-promo-strip': MlPromoStrip,
  'ml-card-grid': MlCardGrid,
  'ml-product-scroller': MlProductScroller,
  'ml-category-carousel': MlCategoryCarousel,
  'ml-promo-popup': MlPromoPopup,
  'ml-quote': MlQuote,
  'ml-roadmap': MlRoadmap,
  'ml-saved': MlSaved,
  'ml-service-strip': MlServiceStrip,
  'ml-stats': MlStats,
  'ml-story': MlStory,
  'ml-subcategories': MlSubcategories,
  'ml-subnav': MlSubnav,
  'product-information': ProductInformation,
  'product-list': ProductList,
  'product-recommendations': ProductRecommendations,
  'search-header': SearchHeader,
  'search-results': SearchResults,
};
