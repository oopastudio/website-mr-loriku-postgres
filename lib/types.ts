// Shapes of the catalogue data in data/*.json (exported from the Shopify storefront).
// The new backend should return the same shapes so the frontend keeps working.

export type ProductImage = {
  id: number;
  src: string;
  width: number;
  height: number;
  position: number;
  variant_ids: number[];
  alt?: string | null;
};

export type Variant = {
  id: number;
  title: string;
  option1: string | null;
  option2: string | null;
  option3: string | null;
  sku: string | null;
  available: boolean;
  price: string;
  compare_at_price: string | null;
  position: number;
  featured_image: ProductImage | null;
};

export type ProductOption = { name: string; position: number; values: string[] };

export type Product = {
  id: number;
  title: string;
  handle: string;
  body_html: string;
  published_at: string;
  created_at: string;
  vendor: string;
  product_type: string;
  tags: string[];
  variants: Variant[];
  images: ProductImage[];
  options: ProductOption[];
};

export type Collection = {
  id: number;
  title: string;
  handle: string;
  description: string;
  published_at: string;
  image: { src: string; width: number; height: number; alt?: string | null } | null;
  products_count: number;
  product_handles: string[];
};

export type MenuItem = { title: string; url: string; items: MenuItem[] };
export type Menu = { title: string; items: MenuItem[] };

export type Page = { handle: string; title: string; template: string | null; body: string };

// Theme content (templates/*.json and section groups), same structure as Shopify's JSON templates.
export type Settings = Record<string, any>;

export type Block = {
  type: string;
  settings?: Settings;
  blocks?: Record<string, Block>;
  block_order?: string[];
  disabled?: boolean;
  static?: boolean;
  name?: string;
};

export type SectionData = Block & { id: string };

export type Template = {
  sections: Record<string, Block>;
  order: string[];
};
